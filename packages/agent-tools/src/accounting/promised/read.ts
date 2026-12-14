import type { SupabaseClient } from '@supabase/supabase-js';
import { moneyText } from '../../ledger/shape';
import {
  type BilledInvoice,
  type PromisedContract,
  type PromisedQuote,
  type PromisedResult,
  comparePromised,
} from './compare';

/**
 * Lee lo prometido (contratos de clientes firmados o vigentes con valor,
 * cotizaciones aceptadas y pedidos sin facturar) y lo facturado (programa
 * contable), y los cruza. Sólo lee.
 */

const PAGE = 1000;
const MAX = 20_000;

async function pages<T>(
  run: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = [];
  for (let from = 0; from < MAX; from += PAGE) {
    const { data, error } = await run(from, from + PAGE - 1);
    if (error) throw error;
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < PAGE) return { rows, truncated: false };
  }
  return { rows, truncated: true };
}

const num = (v: unknown) => Number(v) || 0;
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);

export interface PromisedRead extends PromisedResult {
  /** Hay más facturas de las que se alcanzan a leer: lo facturado puede estar corto. */
  partial: boolean;
  counted: { contracts: number; quotes: number; invoices: number };
}

export async function readPromisedVsInvoiced(
  db: SupabaseClient,
  opts: { today: string },
): Promise<PromisedRead> {
  const [contractsRes, quotesRes] = await Promise.all([
    db
      .from('contracts')
      .select(
        'id, title, client_id, counterparty_name, counterparty_id_number, value_amount, currency, value_note, start_on, end_on, status, counterparty_kind',
      )
      .eq('counterparty_kind', 'cliente')
      .in('status', ['firmado', 'vigente', 'vencido'])
      .gt('value_amount', 0)
      .limit(2000),
    // Una cotización que ya es pedido la representa su pedido: no se cuenta dos veces.
    db
      .from('sales_documents')
      .select(
        'id, kind, number, status, client_id, client_name, client_tax_id, total, currency, accepted_at, issue_date',
      )
      .or('and(kind.eq.quote,status.eq.aceptada),and(kind.eq.order,status.eq.pedido)')
      .limit(2000),
  ]);
  if (contractsRes.error) throw contractsRes.error;
  if (quotesRes.error) throw quotesRes.error;

  const contracts: PromisedContract[] = (
    (contractsRes.data ?? []) as Array<Record<string, unknown>>
  ).map((r) => ({
    id: String(r.id),
    title: String(r.title ?? 'Contrato'),
    clientId: str(r.client_id),
    partyName: str(r.counterparty_name),
    taxId: str(r.counterparty_id_number),
    value: num(r.value_amount),
    currency: String(r.currency ?? 'COP'),
    valueNote: str(r.value_note),
    startOn: str(r.start_on),
    endOn: str(r.end_on),
  }));
  const quotes: PromisedQuote[] = ((quotesRes.data ?? []) as Array<Record<string, unknown>>).map(
    (r) => ({
      id: String(r.id),
      label: `${r.kind === 'order' ? 'PED' : 'COT'}-${r.number}`,
      clientId: str(r.client_id),
      partyName: String(r.client_name ?? 'Sin nombre'),
      taxId: str(r.client_tax_id),
      total: num(r.total),
      currency: String(r.currency ?? 'COP'),
      acceptedOn: (str(r.accepted_at) ?? String(r.issue_date)).slice(0, 10),
      invoiced: false,
    }),
  );

  // Sólo hace falta lo facturado desde la primera fecha prometida.
  const dates = [...contracts.map((c) => c.startOn), ...quotes.map((q) => q.acceptedOn)].filter(
    (d): d is string => !!d,
  );
  const since = dates.length ? dates.reduce((a, d) => (d < a ? d : a)) : opts.today;
  const undated = contracts.some((c) => !c.startOn);
  const inv =
    contracts.length + quotes.length
      ? await pages<Record<string, unknown>>((from, to) => {
          let q = db
            .from('accounting_invoices')
            .select('id, client_id, client_nit, counterparty_name, total, currency, issued_on')
            .eq('annulled', false);
          if (!undated) q = q.gte('issued_on', since);
          return q.order('id', { ascending: true }).range(from, to);
        })
      : { rows: [], truncated: false };
  const invoices: BilledInvoice[] = inv.rows.map((r) => ({
    clientId: str(r.client_id),
    partyName: str(r.counterparty_name),
    taxId: str(r.client_nit),
    total: num(r.total),
    currency: String(r.currency ?? 'COP'),
    issuedOn: String(r.issued_on ?? '').slice(0, 10),
  }));

  return {
    ...comparePromised({ contracts, quotes, invoices, today: opts.today, money: moneyText }),
    partial: inv.truncated,
    counted: { contracts: contracts.length, quotes: quotes.length, invoices: invoices.length },
  };
}
