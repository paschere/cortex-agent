import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * VARIAS CUENTAS POR PROVEEDOR (0252).
 *
 * Hasta la 0252 `integrations` tenía una restricción única (user_id, provider) y
 * las conexiones se guardaban con `upsert … onConflict: 'user_id,provider'`. Esa
 * restricción ya no existe (Google admite N cuentas por persona), así que el
 * `onConflict` fallaría. Aquí vive todo lo que decide DÓNDE se guarda una
 * conexión nueva, en funciones puras para poder probarlo.
 */

/** Lo que el callback necesita saber de una fila que ya existe. */
export interface ExistingAccountRow {
  id: string;
  account_email: string | null;
  scopes: string[] | null;
  refresh_token_enc: string | null;
  is_primary: boolean;
  created_at: string;
}

export type GoogleSavePlan =
  | {
      action: 'update';
      id: string;
      scopes: string[];
      refreshEnc: string | null;
      /** El correo a guardar (null = no tocar). */
      accountEmail: string | null;
      isPrimary: boolean;
    }
  | {
      action: 'insert';
      scopes: string[];
      refreshEnc: string | null;
      accountEmail: string | null;
      isPrimary: boolean;
    };

const norm = (e: string | null | undefined) => (e ?? '').trim().toLowerCase();

/** La principal; si ninguna está marcada, la más antigua. */
function defaultRow(rows: ExistingAccountRow[]): ExistingAccountRow | null {
  if (rows.length === 0) return null;
  return (
    rows.find((r) => r.is_primary) ??
    [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at))[0] ??
    null
  );
}

/**
 * Qué hacer con la cuenta de Google que se acaba de conectar.
 *
 *  - Mismo correo que una fila de la persona: se actualiza ESA fila (permisos
 *    unidos, y el refresh token viejo se conserva sólo dentro de esa cuenta).
 *  - Correo nuevo: fila nueva. Es la principal sólo si la persona no tenía ninguna.
 *  - Sin correo (Google no lo dio): se actualiza la principal, como antes,
 *    en vez de crear un duplicado que nadie sabría identificar.
 */
export function planGoogleAccountSave(input: {
  rows: ExistingAccountRow[];
  email: string | null;
  scopes: string[];
  refreshEnc: string | null;
}): GoogleSavePlan {
  const email = input.email?.trim() || null;
  const target = email
    ? (input.rows.find((r) => norm(r.account_email) === norm(email)) ?? null)
    : defaultRow(input.rows);

  if (target) {
    return {
      action: 'update',
      id: target.id,
      scopes: Array.from(new Set([...(target.scopes ?? []), ...input.scopes])),
      refreshEnc: input.refreshEnc ?? target.refresh_token_enc,
      accountEmail: email,
      isPrimary: target.is_primary,
    };
  }
  return {
    action: 'insert',
    scopes: Array.from(new Set(input.scopes)),
    refreshEnc: input.refreshEnc,
    accountEmail: email,
    isPrimary: !input.rows.some((r) => r.is_primary),
  };
}

/**
 * Guarda la conexión de un proveedor de UNA sola cuenta (HubSpot, Microsoft):
 * actualiza la fila de la persona o crea una principal. Reemplaza al upsert con
 * `onConflict: 'user_id,provider'`.
 */
export async function saveSingleAccountIntegration(
  db: SupabaseClient,
  userId: string,
  provider: string,
  values: Record<string, unknown>,
): Promise<void> {
  const { data: existing, error: readError } = await db
    .from('integrations')
    .select('id')
    .eq('user_id', userId)
    .eq('provider', provider)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (readError) throw new Error(`No se pudo leer la conexión de ${provider}`);
  const row = { ...values, updated_at: new Date().toISOString() };
  const result = existing
    ? await db
        .from('integrations')
        .update(row)
        .eq('id', (existing as { id: string }).id)
    : await db.from('integrations').insert({ user_id: userId, provider, is_primary: true, ...row });
  if (result.error) throw new Error(`No se pudo guardar la conexión de ${provider}`);
}
