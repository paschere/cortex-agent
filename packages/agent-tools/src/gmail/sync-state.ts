import type { SupabaseClient } from '@supabase/supabase-js';
import type { BackfillWindow } from './threads';

/**
 * EL MARCAPÁGINAS DE UN BUZÓN: leerlo y escribirlo, en un solo módulo.
 *
 * Todo lo que toca `gmail_sync_state` pasa por aquí, por la misma razón que
 * `notifications/notify.ts` es el único escritor de los avisos: el día que la
 * tabla gane una columna obligatoria, «revisa todas las funciones que escriben»
 * tiene que ser una frase con un solo destinatario.
 *
 * UNA FILA POR CUENTA (0257). Una persona puede aprender de varias cuentas de
 * Google y cada una lleva su propio marcapáginas. Quien no nombra una cuenta
 * habla de la PRINCIPAL (`pickSyncRow`), que es lo que hacía todo antes. Aprender
 * de una cuenta que no es la principal es opt-in: no hay fila hasta que su dueña
 * la enciende.
 *
 * `db` es SIEMPRE un handle con espacio de trabajo. Nada aquí filtra por
 * `organization_id` a mano y nada aquí puede recibir un cliente crudo.
 */

export interface GmailSyncState {
  /** Clave de la fila (0257). Es lo que usan las escrituras: una persona puede tener varias. */
  id: string;
  userId: string;
  /** La cuenta de Google de la que se aprende. Null = fila sin cuenta (vieja o desconectada). */
  integrationId: string | null;
  organizationId: string;
  emailAddress: string | null;
  spaceId: string | null;
  backfillWindow: BackfillWindow;
  backfillCursor: string | null;
  backfillThreads: number;
  backfillStartedAt: string | null;
  backfillDoneAt: string | null;
  historyId: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  paused: boolean;
}

const COLUMNS =
  'id, user_id, integration_id, organization_id, email_address, space_id, backfill_window, backfill_cursor, backfill_threads, backfill_started_at, backfill_done_at, history_id, last_synced_at, last_error, paused';

interface Row {
  id: string;
  user_id: string;
  integration_id: string | null;
  organization_id: string;
  email_address: string | null;
  space_id: string | null;
  backfill_window: BackfillWindow;
  backfill_cursor: string | null;
  backfill_threads: number;
  backfill_started_at: string | null;
  backfill_done_at: string | null;
  history_id: string | null;
  last_synced_at: string | null;
  last_error: string | null;
  paused: boolean;
}

function toState(row: Row): GmailSyncState {
  return {
    id: row.id,
    userId: row.user_id,
    integrationId: row.integration_id ?? null,
    organizationId: row.organization_id,
    emailAddress: row.email_address,
    spaceId: row.space_id,
    backfillWindow: row.backfill_window,
    backfillCursor: row.backfill_cursor,
    backfillThreads: row.backfill_threads ?? 0,
    backfillStartedAt: row.backfill_started_at,
    backfillDoneAt: row.backfill_done_at,
    historyId: row.history_id,
    lastSyncedAt: row.last_synced_at,
    lastError: row.last_error,
    paused: row.paused ?? false,
  };
}

/**
 * Qué fila de estado corresponde a una petición. PURA: es la regla de «qué
 * cuenta aprende», y se prueba sin base de datos.
 *
 *  - Con cuenta nombrada: sólo la fila de ESA cuenta (nunca la de otra).
 *  - Sin cuenta: la fila de la PRINCIPAL. Si no hay, una fila sin cuenta que siga
 *    activa (la que el código anterior a la 0257 pudo crear sin saber de cuentas);
 *    una sin cuenta y pausada es lo que queda de una cuenta desconectada y no
 *    cuenta como «el aprendizaje de la principal».
 */
export function pickSyncRow<T extends { integration_id: string | null; paused: boolean }>(
  rows: T[],
  primaryIntegrationId: string | null,
  integrationId?: string | null,
): T | null {
  if (integrationId) return rows.find((r) => r.integration_id === integrationId) ?? null;
  if (primaryIntegrationId) {
    const primary = rows.find((r) => r.integration_id === primaryIntegrationId);
    if (primary) return primary;
  }
  return rows.find((r) => !r.integration_id && !r.paused) ?? null;
}

/** La cuenta de Google principal de la persona (la marcada; si no, la más antigua). */
async function primaryGoogleIntegrationId(
  db: SupabaseClient,
  userId: string,
): Promise<string | null> {
  const { data, error } = await db
    .from('integrations')
    .select('id, user_id, is_primary, created_at')
    .eq('user_id', userId)
    .eq('provider', 'google');
  if (error) throw new Error(`No se pudo leer la cuenta de Google: ${error.message}`);
  const own = (data ?? []) as Array<{ id: string; is_primary: boolean; created_at: string }>;
  return (
    own.find((r) => r.is_primary)?.id ??
    [...own].sort((a, b) => a.created_at.localeCompare(b.created_at))[0]?.id ??
    null
  );
}

/**
 * El estado de aprendizaje de UNA cuenta; sin `integrationId`, el de la principal.
 */
export async function getSyncState(
  db: SupabaseClient,
  userId: string,
  integrationId?: string | null,
): Promise<GmailSyncState | null> {
  if (integrationId) {
    const { data, error } = await db
      .from('gmail_sync_state')
      .select(COLUMNS)
      .eq('user_id', userId)
      .eq('integration_id', integrationId)
      .maybeSingle();
    if (error) throw new Error(`No se pudo leer el estado del buzón: ${error.message}`);
    return data ? toState(data as unknown as Row) : null;
  }
  const rows = await listSyncStates(db, userId);
  const primary = await primaryGoogleIntegrationId(db, userId);
  const picked = pickSyncRow(
    rows.map((r) => ({ ...r, integration_id: r.integrationId })),
    primary,
  );
  return picked ? (rows.find((r) => r.id === picked.id) ?? null) : null;
}

/** Todas las filas de aprendizaje de la persona, una por cuenta. */
export async function listSyncStates(
  db: SupabaseClient,
  userId: string,
): Promise<GmailSyncState[]> {
  const { data, error } = await db
    .from('gmail_sync_state')
    .select(COLUMNS)
    .eq('user_id', userId)
    .order('created_at', { ascending: true });
  if (error) throw new Error(`No se pudo leer el estado del buzón: ${error.message}`);
  return ((data ?? []) as unknown as Row[]).map(toState);
}

/** Lo que dice la persona cuando intenta aprender de una segunda cuenta y la clave aún es por persona. */
export const SECOND_ACCOUNT_NOT_READY =
  'Todavía no se puede aprender de una segunda cuenta: falta terminar una actualización de la base de datos. La cuenta principal sigue aprendiendo con normalidad.';

/**
 * Empezar (o volver a empezar) a aprender de una cuenta.
 *
 * EL `historyId` SE GUARDA AQUÍ, ANTES DE BAJAR NADA, y ése es el detalle del
 * que depende que no se pierda correo. La carga histórica puede tardar horas;
 * si el puntero se tomara al terminarla, todo lo que llegara mientras tanto
 * caería en el hueco entre «esto ya no está en la ventana histórica» y «esto
 * todavía no estaba cuando empezó el barrido». Tomándolo al principio, lo peor
 * que pasa es que el primer barrido re-vea unos cuantos hilos que la carga ya
 * archivó — y volver a archivar un hilo idéntico no cuesta ni un embedding.
 *
 * La fila de ESTA cuenta se busca por cuenta; si no existe se ADOPTA la fila sin
 * cuenta de la persona (la de antes de la 0257, o la que dejó una cuenta
 * desconectada) y si tampoco hay, se crea. Adoptar evita acumular filas
 * huérfanas y es lo que permite que esto funcione mientras la clave siga siendo
 * por persona (0257 sin 0258).
 */
export async function startTraining(
  db: SupabaseClient,
  input: {
    userId: string;
    integrationId: string;
    emailAddress: string;
    spaceId: string;
    window: BackfillWindow;
    historyId: string | null;
  },
): Promise<GmailSyncState> {
  const fields = {
    user_id: input.userId,
    integration_id: input.integrationId,
    email_address: input.emailAddress,
    space_id: input.spaceId,
    backfill_window: input.window,
    backfill_cursor: null,
    backfill_threads: 0,
    backfill_started_at: new Date().toISOString(),
    backfill_done_at: null,
    history_id: input.historyId,
    last_error: null,
    paused: false,
  };

  const own = await getSyncState(db, input.userId, input.integrationId);
  let targetId = own?.id ?? null;
  if (!targetId) {
    const { data: loose, error: looseError } = await db
      .from('gmail_sync_state')
      .select('id')
      .eq('user_id', input.userId)
      .is('integration_id', null)
      .limit(1)
      .maybeSingle();
    if (looseError) throw new Error(`No se pudo leer el estado del buzón: ${looseError.message}`);
    targetId = (loose as { id: string } | null)?.id ?? null;
  }

  const result = targetId
    ? await db.from('gmail_sync_state').update(fields).eq('id', targetId).select(COLUMNS).single()
    : await db.from('gmail_sync_state').insert(fields).select(COLUMNS).single();
  if (result.error || !result.data) {
    // 23505: la clave primaria todavía es (user_id) y ya hay una fila de otra cuenta.
    if ((result.error as { code?: string } | null)?.code === '23505') {
      throw new Error(SECOND_ACCOUNT_NOT_READY);
    }
    throw new Error(`No se pudo empezar a aprender de ese buzón: ${result.error?.message}`);
  }
  return toState(result.data as unknown as Row);
}

/** Avanzar la carga histórica una tanda. */
export async function recordBackfillProgress(
  db: SupabaseClient,
  stateId: string,
  input: { cursor: string | null; threadsAdded: number; done: boolean; error?: string | null },
): Promise<void> {
  const { data: current, error: readError } = await db
    .from('gmail_sync_state')
    .select('backfill_threads')
    .eq('id', stateId)
    .maybeSingle();
  if (readError) throw new Error(`No se pudo leer el avance de la carga: ${readError.message}`);
  const { error } = await db
    .from('gmail_sync_state')
    .update({
      backfill_cursor: input.done ? null : input.cursor,
      backfill_threads:
        ((current as { backfill_threads?: number } | null)?.backfill_threads ?? 0) +
        input.threadsAdded,
      backfill_done_at: input.done ? new Date().toISOString() : null,
      last_error: input.error ?? null,
    })
    .eq('id', stateId);
  if (error) throw new Error(`No se pudo anotar el avance de la carga: ${error.message}`);
}

/** Avanzar el puntero diario. Sólo se mueve cuando Gmail devolvió uno nuevo. */
export async function recordSweep(
  db: SupabaseClient,
  stateId: string,
  input: { historyId: string | null; error?: string | null },
): Promise<void> {
  const fields: Record<string, unknown> = {
    last_synced_at: new Date().toISOString(),
    last_error: input.error ?? null,
  };
  // Un `historyId` nulo NO se escribe: borrar el puntero convertiría el barrido
  // de mañana en una relectura por fecha sin que nadie lo hubiera pedido.
  if (input.historyId) fields.history_id = input.historyId;
  const { error } = await db.from('gmail_sync_state').update(fields).eq('id', stateId);
  if (error) throw new Error(`No se pudo anotar el barrido: ${error.message}`);
}

/** El interruptor. Lo usa la persona, y lo usa el barrido cuando el permiso se cayó. */
export async function setPaused(
  db: SupabaseClient,
  stateId: string,
  paused: boolean,
  reason?: string,
): Promise<void> {
  const { error } = await db
    .from('gmail_sync_state')
    .update({ paused, last_error: paused ? (reason ?? null) : null })
    .eq('id', stateId);
  if (error) throw new Error(`No se pudo cambiar el interruptor del buzón: ${error.message}`);
}

/**
 * Pausa el aprendizaje de una cuenta que se desconecta, ANTES de borrarla (la
 * clave foránea deja la fila sin cuenta). Conserva todo lo aprendido. Devuelve
 * cuántas filas pausó.
 */
export async function pauseSyncForAccount(
  db: SupabaseClient,
  userId: string,
  integrationId: string,
  reason: string,
): Promise<number> {
  const { data, error } = await db
    .from('gmail_sync_state')
    .update({ paused: true, last_error: reason })
    .eq('user_id', userId)
    .eq('integration_id', integrationId)
    .select('id');
  if (error) throw new Error(`No se pudo pausar el aprendizaje de la cuenta: ${error.message}`);
  return (data ?? []).length;
}
