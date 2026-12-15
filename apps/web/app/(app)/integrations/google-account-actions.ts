'use server';

import { canManageAccounting } from '@/lib/accounting/card';
import { requireSession } from '@/lib/session';
import { getOrgScopedClient } from '@/lib/supabase/service';
import { pauseSyncForAccount } from '@cortex/agent-tools';
import { decryptToken, logger } from '@cortex/core';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';

/**
 * ACCIONES SOBRE LAS CUENTAS DE GOOGLE (0252): hacer principal, compartir con la
 * empresa y desconectar. Cada una vuelve a comprobar en el servidor de quién es
 * la fila y qué rol tiene quien la pide: lo que llegue del navegador no cuenta.
 *
 *  - Hacer principal / desconectar: sólo la dueña de la fila.
 *  - Compartir / dejar de compartir: dueña de la fila Y dueños o administradores
 *    de la empresa (compartir una cuenta es dar lectura de su correo y su Drive).
 *
 * Lo que Cortex aprende en segundo plano es POR CUENTA (0257): el aprendizaje de
 * Gmail (`gmail_sync_state`), la carpeta de Drive enlazada (`gdrive_sync_state`)
 * y la importación de reuniones (`integrations.meet_import`). «Hacer principal»
 * sólo mueve la marca: no enciende, apaga ni traslada nada de eso. Desconectar
 * una cuenta pausa lo suyo y conserva todo lo ya aprendido.
 */

export type AccountActionResult = { ok: true; note: string } | { ok: false; error: string };

const idSchema = z.string().uuid();

type OwnedRow = {
  id: string;
  user_id: string;
  is_primary: boolean;
  shared: boolean;
  account_email: string | null;
  access_token_enc: string | null;
  refresh_token_enc: string | null;
  created_at: string;
};

async function loadOwn(id: string) {
  const user = await requireSession();
  const db = getOrgScopedClient(user.organization.id);
  const { data, error } = await db
    .from('integrations')
    .select(
      'id, user_id, is_primary, shared, account_email, access_token_enc, refresh_token_enc, created_at',
    )
    .eq('id', id)
    .eq('provider', 'google')
    .maybeSingle();
  if (error) return { user, db, row: null, failed: true as const };
  const row = (data as OwnedRow | null) ?? null;
  // Una fila ajena se trata igual que una que no existe.
  return { user, db, row: row && row.user_id === user.id ? row : null, failed: false as const };
}

const NOT_FOUND = 'Esa cuenta ya no está conectada.';

export async function makeGoogleAccountPrimary(rawId: string): Promise<AccountActionResult> {
  const parsed = idSchema.safeParse(rawId);
  if (!parsed.success) return { ok: false, error: NOT_FOUND };
  try {
    const { user, db, row, failed } = await loadOwn(parsed.data);
    if (failed) return { ok: false, error: 'No se pudo leer la cuenta. Intenta otra vez.' };
    if (!row) return { ok: false, error: NOT_FOUND };
    if (row.is_primary) return { ok: true, note: 'Ya es la principal.' };
    // Primero se suelta la marca vieja (el índice único admite una sola principal).
    const drop = await db
      .from('integrations')
      .update({ is_primary: false })
      .eq('user_id', user.id)
      .eq('provider', 'google')
      .eq('is_primary', true);
    if (drop.error) return { ok: false, error: 'No se pudo cambiar la cuenta principal.' };
    const set = await db.from('integrations').update({ is_primary: true }).eq('id', row.id);
    if (set.error) {
      // Se deja como estaba: sin principal marcada, Cortex usa la más antigua.
      return { ok: false, error: 'No se pudo cambiar la cuenta principal.' };
    }
    revalidatePath('/integrations');
    return {
      ok: true,
      note: 'Ahora es la principal: la usa Cortex cuando no le dices otra. Lo que aprende en segundo plano sigue en la cuenta donde lo activaste.',
    };
  } catch (err) {
    logger.error({ err }, 'google accounts: hacer principal falló');
    return { ok: false, error: 'No se pudo cambiar la cuenta principal.' };
  }
}

export async function setGoogleAccountShared(
  rawId: string,
  shared: boolean,
): Promise<AccountActionResult> {
  const parsed = idSchema.safeParse(rawId);
  if (!parsed.success) return { ok: false, error: NOT_FOUND };
  try {
    const { user, db, row, failed } = await loadOwn(parsed.data);
    if (!canManageAccounting(user.organization.role))
      return {
        ok: false,
        error: 'Sólo los dueños y administradores de la empresa pueden compartir una cuenta.',
      };
    if (failed) return { ok: false, error: 'No se pudo leer la cuenta. Intenta otra vez.' };
    if (!row) return { ok: false, error: NOT_FOUND };
    const { error } = await db.from('integrations').update({ shared }).eq('id', row.id);
    if (error) return { ok: false, error: 'No se pudo cambiar si la cuenta se comparte.' };
    revalidatePath('/integrations');
    return {
      ok: true,
      note: shared
        ? 'Compartida: el equipo puede consultar su correo, Drive y calendario desde el chat.'
        : 'Ya no se comparte con la empresa.',
    };
  } catch (err) {
    logger.error({ err }, 'google accounts: compartir falló');
    return { ok: false, error: 'No se pudo cambiar si la cuenta se comparte.' };
  }
}

/** Avisa a Google que el permiso se retiró. Mejor esfuerzo: si falla, la fila se borra igual. */
async function revokeAtGoogle(row: OwnedRow): Promise<void> {
  const enc = row.refresh_token_enc ?? row.access_token_enc;
  if (!enc) return;
  try {
    await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: decryptToken(enc) }),
      signal: AbortSignal.timeout(5000),
    });
  } catch (err) {
    logger.warn({ err }, 'google accounts: no se pudo revocar el permiso en Google');
  }
}

export async function disconnectGoogleAccount(rawId: string): Promise<AccountActionResult> {
  const parsed = idSchema.safeParse(rawId);
  if (!parsed.success) return { ok: false, error: NOT_FOUND };
  try {
    const { user, db, row, failed } = await loadOwn(parsed.data);
    if (failed) return { ok: false, error: 'No se pudo leer la cuenta. Intenta otra vez.' };
    if (!row) return { ok: false, error: NOT_FOUND };

    // PRIMERO se pausa lo que se aprendía de esta cuenta (la clave foránea deja
    // la fila sin cuenta al borrarla): el aprendizaje de su correo y las
    // carpetas de Drive que se leían con ella. No se borra nada de lo aprendido.
    // Si no se puede pausar, no se desconecta: dejar el aprendizaje activo sin
    // cuenta sería peor que fallar.
    try {
      await pauseSyncForAccount(
        db,
        user.id,
        row.id,
        'Se desconectó esta cuenta de Google. Vuelve a conectarla y a encender el aprendizaje si quieres retomarlo.',
      );
      const drive = await db
        .from('gdrive_sync_state')
        .update({ paused: true })
        .eq('integration_id', row.id)
        .eq('owner_user_id', user.id);
      if (drive.error) throw new Error(drive.error.message);
    } catch (err) {
      logger.error({ err }, 'google accounts: no se pudo pausar lo que se aprendía de la cuenta');
      return { ok: false, error: 'No se pudo pausar lo que Cortex aprende de esa cuenta.' };
    }

    await revokeAtGoogle(row);
    const del = await db.from('integrations').delete().eq('id', row.id).eq('user_id', user.id);
    if (del.error) return { ok: false, error: 'No se pudo desconectar la cuenta.' };

    if (row.is_primary) {
      // Si quedan otras, la más antigua pasa a ser la principal. Sólo cambia la
      // marca: lo que aprende cada cuenta no se mueve de una a otra.
      const { data: rest, error: restError } = await db
        .from('integrations')
        .select('id')
        .eq('user_id', user.id)
        .eq('provider', 'google')
        .order('created_at', { ascending: true })
        .limit(1);
      if (restError)
        logger.warn({ err: restError }, 'google accounts: no se pudo elegir otra principal');
      const next = (rest as Array<{ id: string }> | null)?.[0];
      if (next) {
        await db.from('integrations').update({ is_primary: true }).eq('id', next.id);
      }
    }
    revalidatePath('/integrations');
    return { ok: true, note: 'Cuenta desconectada.' };
  } catch (err) {
    logger.error({ err }, 'google accounts: desconectar falló');
    return { ok: false, error: 'No se pudo desconectar la cuenta.' };
  }
}

/**
 * Importar (o no) las reuniones de Meet de una cuenta propia. Cada cuenta decide
 * aparte: una cuenta nueva no importa nada hasta que su dueña lo pide.
 */
export async function setGoogleAccountMeetImport(
  rawId: string,
  on: boolean,
): Promise<AccountActionResult> {
  const parsed = idSchema.safeParse(rawId);
  if (!parsed.success) return { ok: false, error: NOT_FOUND };
  try {
    const { user, db, row, failed } = await loadOwn(parsed.data);
    if (failed) return { ok: false, error: 'No se pudo leer la cuenta. Intenta otra vez.' };
    if (!row) return { ok: false, error: NOT_FOUND };
    const { error } = await db
      .from('integrations')
      .update({ meet_import: on })
      .eq('id', row.id)
      .eq('user_id', user.id);
    if (error) return { ok: false, error: 'No se pudo cambiar la importación de reuniones.' };
    revalidatePath('/integrations');
    return {
      ok: true,
      note: on
        ? 'Cortex importará las transcripciones de las reuniones de esta cuenta, a tu espacio privado.'
        : 'Cortex dejó de importar las reuniones de esta cuenta. Lo ya importado se queda.',
    };
  } catch (err) {
    logger.error({ err }, 'google accounts: importar reuniones falló');
    return { ok: false, error: 'No se pudo cambiar la importación de reuniones.' };
  }
}
