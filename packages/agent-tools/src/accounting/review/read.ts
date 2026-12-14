import type { SupabaseClient } from '@supabase/supabase-js';
import type { ReviewInvoice, ReviewMovement, ReviewPayable } from './types';

/**
 * LA LECTURA DEL REVISOR. Sólo lee: pagina de a 1.000 filas (PostgREST corta
 * ahí) hasta un tope, y adapta cada fila a la forma plana de las reglas.
 */

export const PAGE_SIZE = 1000;
/** Tope por tabla: más que esto no cabe en una revisión interactiva. */
export const MAX_ROWS = 20_000;
/** El libro se mira un año atrás: lo más viejo ya no es «sin asociar», es historia. */
export const LEDGER_LOOKBACK_DAYS = 365;

export interface ReviewReadResult {
  invoices: ReviewInvoice[];
  movements: ReviewMovement[];
  payables: ReviewPayable[];
  /** Si una tabla pasó el tope, la revisión de esa parte es parcial. */
  truncated: { invoices: boolean; movements: boolean };
}

const INVOICE_COLUMNS =
  'id, source_system, doc_number, client_id, client_nit, counterparty_name, currency, total, balance, issued_on, due_on, annulled';
const MOVEMENT_COLUMNS =
  'id, kind, status, amount, currency, date, doc_number, counterparty_name, counterparty_tax_id, category, description, duplicate_of, excluded_reason';

type Row = Record<string, unknown>;

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

async function readAll(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: unknown }>,
): Promise<{ rows: Row[]; truncated: boolean }> {
  const rows: Row[] = [];
  while (rows.length < MAX_ROWS) {
    const { data, error } = await fetchPage(rows.length, rows.length + PAGE_SIZE - 1);
    if (error) throw error;
    const page = data ?? [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

export function toReviewInvoice(r: Row): ReviewInvoice {
  return {
    id: String(r.id),
    sourceSystem: str(r.source_system) ?? 'desconocido',
    docNumber: str(r.doc_number),
    clientId: str(r.client_id),
    taxId: str(r.client_nit),
    name: str(r.counterparty_name),
    currency: str(r.currency) ?? 'COP',
    total: num(r.total),
    balance: num(r.balance),
    issuedOn: str(r.issued_on),
    dueOn: str(r.due_on),
    annulled: r.annulled === true,
  };
}

export function toReviewMovement(r: Row): ReviewMovement {
  return {
    id: String(r.id),
    kind: r.kind as ReviewMovement['kind'],
    status: r.status as ReviewMovement['status'],
    amount: num(r.amount),
    currency: str(r.currency) ?? 'COP',
    date: String(r.date ?? '').slice(0, 10),
    docNumber: str(r.doc_number),
    counterpartyName: str(r.counterparty_name),
    counterpartyTaxId: str(r.counterparty_tax_id),
    category: str(r.category),
    description: str(r.description) ?? '',
    duplicateOf: str(r.duplicate_of),
    excludedReason: str(r.excluded_reason),
  };
}

/** Las facturas de proveedor se comparan dos años atrás: un cobro repetido suele llegar meses después. */
export const PAYABLE_LOOKBACK_DAYS = 730;

export function toReviewPayable(r: Row): ReviewPayable {
  return {
    id: String(r.id),
    source: str(r.source) ?? 'manual',
    docNumber: str(r.doc_number),
    supplierTaxId: str(r.supplier_nit),
    supplierName: str(r.supplier_name),
    currency: str(r.currency) ?? 'COP',
    total: num(r.total),
    issuedOn: str(r.issue_date)?.slice(0, 10) ?? null,
    status: str(r.status) ?? 'recibida',
  };
}

function minusDays(iso: string, days: number): string {
  const t = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) - days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

export async function loadReviewInput(
  db: SupabaseClient,
  opts: { today: string },
): Promise<ReviewReadResult> {
  const since = minusDays(opts.today, LEDGER_LOOKBACK_DAYS);
  // Se ordena por id para que la paginación con range no repita ni salte filas.
  const [inv, mov, pay] = await Promise.all([
    readAll((from, to) =>
      db
        .from('accounting_invoices')
        .select(INVOICE_COLUMNS)
        .order('id', { ascending: true })
        .range(from, to),
    ),
    readAll((from, to) =>
      db
        .from('ledger_movements')
        .select(MOVEMENT_COLUMNS)
        .gte('date', since)
        .is('duplicate_of', null)
        .is('excluded_reason', null)
        .neq('status', 'cancelled')
        .order('date', { ascending: false })
        .order('id', { ascending: true })
        .range(from, to),
    ),
    // Por pagar (0181). Si la tabla no se puede leer, esa regla no corre: el
    // resto de la revisión no se cae por eso.
    readAll((from, to) =>
      db
        .from('payable_invoices')
        .select(
          'id, source, doc_number, supplier_nit, supplier_name, currency, total, issue_date, status',
        )
        .neq('status', 'rechazada')
        .gte('issue_date', minusDays(opts.today, PAYABLE_LOOKBACK_DAYS))
        .order('id', { ascending: true })
        .range(from, to),
    ).catch(() => ({ rows: [] as Row[], truncated: false })),
  ]);
  return {
    invoices: inv.rows.map(toReviewInvoice),
    movements: mov.rows.map(toReviewMovement),
    payables: pay.rows.map(toReviewPayable),
    truncated: { invoices: inv.truncated, movements: mov.truncated },
  };
}
