import { NotFoundError, ValidationError } from '@cortex/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  type Candidate,
  type MovementReason,
  type ReviewSide,
  type SourceRecord,
  findInvoiceCandidates,
} from './candidates';
import { type Decisions, type FactReason, REASON_TEXT } from './identity';

/**
 * LA COLA DE POSIBLES DUPLICADOS (0249): guardar los pares dudosos, leer lo que
 * una persona decidió, y aplicar su decisión.
 *
 * Las cifras nunca escriben aquí: LEEN `loadDecisions`. Quien escribe es el
 * barrido (`scanInvoiceDuplicates`, tras cada sincronización y a pedido) y el
 * libro cuando encuentra dos gemelos posibles.
 */

export type ReviewStatus = 'open' | 'same' | 'different';

export interface DuplicateReview {
  id: string;
  domain: 'invoice' | 'movement';
  pairKey: string;
  left: ReviewSide;
  right: ReviewSide;
  reason: string;
  reasonText: string;
  autoMerged: boolean;
  status: ReviewStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  note: string | null;
  createdAt: string;
}

interface Row {
  id: string;
  domain: 'invoice' | 'movement';
  pair_key: string;
  left_ref: ReviewSide;
  right_ref: ReviewSide;
  reason: string;
  auto_merged: boolean;
  status: ReviewStatus;
  decided_by: string | null;
  decided_at: string | null;
  note: string | null;
  created_at: string;
}

const COLUMNS =
  'id, domain, pair_key, left_ref, right_ref, reason, auto_merged, status, decided_by, decided_at, note, created_at';

const MOVEMENT_REASON_TEXT: Record<MovementReason, string> = {
  varios_gemelos:
    'Hay más de un movimiento con el mismo valor y la misma fecha en otra fuente: Cortex no eligió ninguno.',
  gemelo_por_nombre:
    'Mismo valor y casi la misma fecha en dos fuentes; coinciden por el nombre, sin NIT que lo confirme.',
};

export function reasonText(reason: string): string {
  return (
    REASON_TEXT[reason as FactReason] ??
    MOVEMENT_REASON_TEXT[reason as MovementReason] ??
    'Se parecen entre sí.'
  );
}

/** La tabla todavía no existe (la migración no se ha aplicado): la cola está vacía, no rota. */
function isMissingTable(error: unknown): boolean {
  const e = error as { code?: string; message?: string } | null;
  return (
    e?.code === '42P01' ||
    e?.code === 'PGRST205' ||
    /duplicate_reviews.*(does not exist|schema cache)/i.test(e?.message ?? '')
  );
}

function adapt(row: Row): DuplicateReview {
  return {
    id: row.id,
    domain: row.domain,
    pairKey: row.pair_key,
    left: row.left_ref,
    right: row.right_ref,
    reason: row.reason,
    reasonText: reasonText(row.reason),
    autoMerged: row.auto_merged,
    status: row.status,
    decidedBy: row.decided_by,
    decidedAt: row.decided_at,
    note: row.note,
    createdAt: row.created_at,
  };
}

/** Lo que las personas ya decidieron, para pasárselo a la regla. */
export async function loadDecisions(
  db: SupabaseClient,
  domain?: 'invoice' | 'movement',
): Promise<Decisions> {
  const out = new Map<string, 'same' | 'different'>();
  try {
    let q = db.from('duplicate_reviews').select('pair_key, status').neq('status', 'open');
    if (domain) q = q.eq('domain', domain);
    const { data, error } = await q.limit(5000);
    if (error) throw error;
    for (const r of (data ?? []) as Array<{ pair_key: string; status: ReviewStatus }>)
      if (r.status !== 'open') out.set(r.pair_key, r.status);
  } catch (error) {
    // Una cola que no se puede leer no puede tumbar la cartera: decide la regla sola.
    if (!isMissingTable(error)) console.warn('duplicate_reviews: no se pudieron leer', error);
  }
  return out;
}

/**
 * Deja en la cola los pares nuevos. Uno que ya estaba (abierto o decidido) no
 * se toca: lo decidido no se reabre porque el barrido lo vuelva a ver.
 */
export async function recordCandidates(
  db: SupabaseClient,
  candidates: readonly Candidate[],
): Promise<number> {
  if (!candidates.length) return 0;
  let added = 0;
  for (let i = 0; i < candidates.length; i += 200) {
    const batch = candidates.slice(i, i + 200).map((c) => ({
      domain: c.domain,
      pair_key: c.pairKey,
      left_ref: c.left,
      right_ref: c.right,
      reason: c.reason,
      auto_merged: c.autoMerged,
    }));
    const { data, error } = await db
      .from('duplicate_reviews')
      .upsert(batch, { onConflict: 'organization_id,pair_key', ignoreDuplicates: true })
      .select('id');
    if (error) {
      if (isMissingTable(error)) return added;
      throw error;
    }
    added += (data ?? []).length;
  }
  return added;
}

export async function listReviews(
  db: SupabaseClient,
  opts: { status?: ReviewStatus; domain?: 'invoice' | 'movement'; limit?: number } = {},
): Promise<DuplicateReview[]> {
  let q = db
    .from('duplicate_reviews')
    .select(COLUMNS)
    .eq('status', opts.status ?? 'open')
    .order('created_at', { ascending: false });
  if (opts.domain) q = q.eq('domain', opts.domain);
  const { data, error } = await q.limit(Math.min(opts.limit ?? 200, 500));
  if (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }
  return ((data ?? []) as unknown as Row[]).map(adapt);
}

export async function countOpenReviews(db: SupabaseClient): Promise<number> {
  const { count, error } = await db
    .from('duplicate_reviews')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'open');
  if (error) return 0;
  return count ?? 0;
}

/**
 * Lo que una persona decide sobre un par. Para facturas basta guardarlo: las
 * cifras lo leen. Para movimientos del libro además se aplica en el libro,
 * porque allí «cuenta una vez» es una columna (`duplicate_of`).
 * `decision: 'open'` deshace una decisión.
 */
export async function resolveReview(
  db: SupabaseClient,
  input: { id: string; decision: ReviewStatus; userId: string | null; note?: string | null },
): Promise<DuplicateReview> {
  if (!['open', 'same', 'different'].includes(input.decision))
    throw new ValidationError('La decisión tiene que ser: la misma, distintas o reabrir.');
  const { data: found, error: readError } = await db
    .from('duplicate_reviews')
    .select(COLUMNS)
    .eq('id', input.id)
    .maybeSingle();
  if (readError) throw readError;
  if (!found) throw new NotFoundError('Ese par ya no está en la cola.');
  const row = found as unknown as Row;

  if (row.domain === 'movement') await applyToLedger(db, row, input.decision);

  const now = new Date().toISOString();
  const { data, error } = await db
    .from('duplicate_reviews')
    .update({
      status: input.decision,
      decided_by: input.decision === 'open' ? null : input.userId,
      decided_at: input.decision === 'open' ? null : now,
      note: input.note?.trim().slice(0, 500) || null,
      updated_at: now,
    })
    .eq('id', input.id)
    .select(COLUMNS)
    .single();
  if (error) throw error;
  return adapt(data as unknown as Row);
}

/** Quién manda entre dos fuentes del libro cuando una persona dice que son el mismo movimiento. */
const LEDGER_RANK = ['bank', 'accounting', 'payment', 'document', 'sheet', 'manual', 'chat'];

async function applyToLedger(db: SupabaseClient, row: Row, decision: ReviewStatus): Promise<void> {
  const ids = [row.left_ref.id, row.right_ref.id];
  const { data, error } = await db
    .from('ledger_movements')
    .select('id, source_kind, duplicate_of, created_at')
    .in('id', ids);
  if (error) throw error;
  const rows = (data ?? []) as Array<{
    id: string;
    source_kind: string;
    duplicate_of: string | null;
    created_at: string;
  }>;
  // Si alguna de las dos ya no existe, no hay nada que aplicar: la decisión igual se guarda.
  if (rows.length < 2) return;
  const now = new Date().toISOString();
  const [a, b] = rows as [(typeof rows)[number], (typeof rows)[number]];

  if (decision === 'same') {
    const rank = (r: (typeof rows)[number]) => {
      const at = LEDGER_RANK.indexOf(r.source_kind);
      return at < 0 ? LEDGER_RANK.length : at;
    };
    const primary =
      rank(a) < rank(b) || (rank(a) === rank(b) && a.created_at <= b.created_at) ? a : b;
    const loser = primary.id === a.id ? b : a;
    // La que manda queda limpia; la otra, y las que le apuntaban, pasan a apuntarle.
    const steps = [
      db
        .from('ledger_movements')
        .update({ duplicate_of: null, updated_at: now })
        .eq('id', primary.id),
      db
        .from('ledger_movements')
        .update({ duplicate_of: primary.id, updated_at: now })
        .eq('id', loser.id),
      db
        .from('ledger_movements')
        .update({ duplicate_of: primary.id, updated_at: now })
        .eq('duplicate_of', loser.id),
    ];
    for (const step of steps) {
      const { error: e } = await step;
      if (e) throw e;
    }
    return;
  }

  // 'different' o 'open': si una apuntaba a la otra, se separan y las dos vuelven a contar.
  for (const [one, other] of [
    [a, b],
    [b, a],
  ] as const) {
    if (one.duplicate_of !== other.id) continue;
    const { error: e } = await db
      .from('ledger_movements')
      .update({ duplicate_of: null, updated_at: now })
      .eq('id', one.id);
    if (e) throw e;
  }
}

// ---------------------------------------------------------------------------
// El barrido de facturas por cobrar
// ---------------------------------------------------------------------------

const SYSTEM_LABEL: Record<string, string> = {
  siigo: 'Siigo',
  alegra: 'Alegra',
  quickbooks: 'QuickBooks',
};

const numOf = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};
const strOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

async function pages(
  db: SupabaseClient,
  table: string,
  columns: string,
  filter: (q: any) => any,
  max = 20_000,
): Promise<Array<Record<string, unknown>>> {
  const out: Array<Record<string, unknown>> = [];
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await filter(db.from(table).select(columns))
      .order('id', { ascending: true })
      .range(from, from + 999);
    if (error) throw error;
    const rows = (data ?? []) as Array<Record<string, unknown>>;
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}

/** Las facturas por cobrar de todas las fuentes, cada una con de dónde salió. */
export async function loadReceivableRecords(db: SupabaseClient): Promise<SourceRecord[]> {
  const out: SourceRecord[] = [];
  const accounting = await pages(
    db,
    'accounting_invoices',
    'id, source_system, doc_number, client_id, client_nit, counterparty_name, currency, total, issued_on',
    (q) => q.eq('annulled', false),
  );
  for (const r of accounting) {
    const system = strOf(r.source_system) ?? 'programa';
    out.push({
      ref: { table: 'accounting_invoices', id: String(r.id) },
      system,
      origin: SYSTEM_LABEL[system] ?? system,
      docNumber: strOf(r.doc_number),
      party: {
        id: strOf(r.client_id),
        taxId: strOf(r.client_nit),
        name: strOf(r.counterparty_name),
      },
      partyName: strOf(r.counterparty_name),
      currency: strOf(r.currency),
      total: numOf(r.total),
      date: strOf(r.issued_on),
    });
  }
  let documents: Array<Record<string, unknown>> = [];
  try {
    documents = await pages(
      db,
      'document_extractions',
      'id, doc_number, client_id, counterparty_nit, counterparty_name, total_amount, currency, issued_on',
      (q) =>
        q
          .eq('review_state', 'confirmed')
          .eq('doc_type', 'invoice')
          .eq('financial_role', 'receivable'),
    );
  } catch {
    documents = [];
  }
  for (const r of documents) {
    out.push({
      ref: { table: 'document_extractions', id: String(r.id) },
      system: 'documento',
      origin: 'Documento leído',
      docNumber: strOf(r.doc_number),
      party: {
        id: strOf(r.client_id),
        taxId: strOf(r.counterparty_nit),
        name: strOf(r.counterparty_name),
      },
      partyName: strOf(r.counterparty_name),
      currency: strOf(r.currency),
      total: numOf(r.total_amount),
      date: strOf(r.issued_on),
    });
  }
  return out;
}

export interface ScanResult {
  /** Registros comparados. */
  scanned: number;
  /** Pares dudosos que la regla encontró en este barrido. */
  found: number;
  /** De ésos, cuántos son nuevos en la cola. */
  added: number;
}

/**
 * Compara las facturas por cobrar de todas las fuentes y deja en la cola los
 * pares que la regla no resolvió con certeza. Barato y repetible: no cambia
 * ninguna cifra, sólo llena la cola.
 */
export async function scanInvoiceDuplicates(db: SupabaseClient): Promise<ScanResult> {
  const records = await loadReceivableRecords(db);
  const decisions = await loadDecisions(db, 'invoice');
  const candidates = findInvoiceCandidates(records, decisions);
  const added = await recordCandidates(db, candidates);
  return { scanned: records.length, found: candidates.length, added };
}
