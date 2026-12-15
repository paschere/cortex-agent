import type { SupabaseClient } from '@supabase/supabase-js';
import { accountingTableSlug } from '../tables';
import {
  type CrosscheckRow,
  type CrosscheckSummary,
  type PartyBalanceValue,
  buildCrosscheckInputs,
  compareTotals,
  lastMonths,
  partyTotals,
  summarizeCrosscheck,
} from './compare';

/**
 * EL CHEQUEO DIARIO, CON LA BASE. Lee lo que Cortex tiene y lo que el programa
 * entregó (tablas `<programa>_…` que llena la sincronización), compara con
 * `compare.ts` y guarda el último resultado (0255). Sólo lee de las tablas del
 * programa; lo único que escribe es `accounting_crosschecks`.
 */

const TABLE = 'accounting_crosschecks';
const PAGE = 1000;
const MAX_ROWS = 20_000;
const MONTHS_COMPARED = 3;

type Row = Record<string, unknown>;

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const text = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

async function trackerId(db: SupabaseClient, slug: string): Promise<string | null> {
  const { data, error } = await db.from('trackers').select('id').eq('slug', slug).maybeSingle();
  if (error) throw error;
  return (data as { id?: string } | null)?.id ?? null;
}

/** Los valores de una tabla del programa; null si todavía no existe. */
async function trackerValues(
  db: SupabaseClient,
  slug: string,
  filter: (q: any) => any = (q) => q,
): Promise<Row[] | null> {
  const id = await trackerId(db, slug);
  if (!id) return null;
  const out: Row[] = [];
  for (let from = 0; from < MAX_ROWS; from += PAGE) {
    const { data, error } = await filter(
      db.from('tracker_rows').select('values').eq('tracker_id', id),
    ).range(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as Array<{ values: Row | null }>;
    out.push(...rows.map((r) => r.values ?? {}));
    if (rows.length < PAGE) break;
  }
  return out;
}

async function optional<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

export interface StoredCrosscheck {
  provider: string;
  runOn: string;
  ranAt: string;
  rows: CrosscheckRow[];
  summary: CrosscheckSummary;
  maxAbsDiff: number;
}

/** Calcula el chequeo de un programa sin guardarlo. */
export async function computeCrosscheck(
  db: SupabaseClient,
  input: { provider: string; programName: string; today: string },
): Promise<CrosscheckRow[]> {
  const { provider, today } = input;
  const months = lastMonths(today, MONTHS_COMPARED);
  const since = `${months[0]}-01`;

  const parties = await optional(() =>
    trackerValues(db, accountingTableSlug(provider, 'party_balances')),
  );
  const partyRows = (parties ?? []) as PartyBalanceValue[];
  const receivables = parties ? partyTotals(partyRows, ['1305']) : null;
  const payables = parties ? partyTotals(partyRows, ['2205', '2335']) : null;

  // Cortex: facturas de venta del programa (sin anuladas).
  const invoices = await optional(async () => {
    const out: Row[] = [];
    for (let from = 0; from < MAX_ROWS; from += PAGE) {
      const { data, error } = await db
        .from('accounting_invoices')
        .select('total, balance, issued_on')
        .eq('source_system', provider)
        .eq('annulled', false)
        .order('id', { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw error;
      out.push(...((data ?? []) as Row[]));
      if ((data ?? []).length < PAGE) break;
    }
    return out;
  });
  const salesByMonth = invoices ? new Map<string, number>() : null;
  let receivableBalance: number | null = null;
  if (invoices && salesByMonth) {
    receivableBalance = 0;
    for (const r of invoices) {
      receivableBalance += num(r.balance);
      const m = text(r.issued_on).slice(0, 7);
      if (m >= since.slice(0, 7)) salesByMonth.set(m, (salesByMonth.get(m) ?? 0) + num(r.total));
    }
  }

  // Cortex: compras del programa (sin anuladas).
  const purchases = await optional(() =>
    trackerValues(db, accountingTableSlug(provider, 'purchases'), (q) =>
      q.neq('values->>estado', 'Anulada'),
    ),
  );
  const purchasesByMonth = purchases ? new Map<string, number>() : null;
  let payableBalance: number | null = null;
  if (purchases && purchasesByMonth) {
    payableBalance = 0;
    for (const r of purchases) {
      payableBalance += num(r.saldo);
      const m = text(r.fecha).slice(0, 7);
      if (m >= since.slice(0, 7)) purchasesByMonth.set(m, (purchasesByMonth.get(m) ?? 0) + num(r.total));
    }
  }

  return compareTotals(
    buildCrosscheckInputs({
      programName: input.programName,
      today,
      months,
      receivables,
      payables,
      cortex: { salesByMonth, purchasesByMonth, receivableBalance, payableBalance },
    }),
  );
}

function adapt(r: Row): StoredCrosscheck {
  const rows = (Array.isArray(r.rows) ? r.rows : []) as CrosscheckRow[];
  return {
    provider: text(r.provider),
    runOn: text(r.run_on).slice(0, 10),
    ranAt: text(r.ran_at),
    rows,
    summary: summarizeCrosscheck(rows),
    maxAbsDiff: num(r.max_abs_diff),
  };
}

const COLUMNS = 'provider, run_on, ran_at, rows, max_abs_diff';

function isMissingTable(error: unknown): boolean {
  const e = error as { code?: string; message?: string } | null;
  return e?.code === '42P01' || e?.code === 'PGRST205' || /accounting_crosschecks/i.test(e?.message ?? '');
}

/** Los últimos chequeos guardados, uno por programa. Sin la tabla (0255), vacío. */
export async function listCrosschecks(db: SupabaseClient): Promise<StoredCrosscheck[]> {
  const { data, error } = await db.from(TABLE).select(COLUMNS).order('ran_at', { ascending: false });
  if (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }
  return ((data ?? []) as Row[]).map(adapt);
}

/** ¿Ya se corrió hoy para este programa? */
export async function crosscheckRanToday(
  db: SupabaseClient,
  provider: string,
  today: string,
): Promise<boolean> {
  const { data, error } = await db
    .from(TABLE)
    .select('run_on')
    .eq('provider', provider)
    .maybeSingle();
  if (error) return false;
  return text((data as Row | null)?.run_on).slice(0, 10) === today;
}

/** Calcula y guarda el chequeo de hoy. Una vez por día y por programa salvo `force`. */
export async function runCrosscheck(
  db: SupabaseClient,
  input: { provider: string; programName: string; today: string; force?: boolean },
): Promise<StoredCrosscheck | null> {
  if (!input.force && (await crosscheckRanToday(db, input.provider, input.today))) return null;
  const rows = await computeCrosscheck(db, input);
  const summary = summarizeCrosscheck(rows);
  const maxAbsDiff = rows.reduce((m, r) => Math.max(m, Math.abs(r.status === 'diferencia' ? (r.diff ?? 0) : 0)), 0);
  const ranAt = new Date().toISOString();
  const { error } = await db.from(TABLE).upsert(
    {
      provider: input.provider,
      run_on: input.today,
      ran_at: ranAt,
      rows,
      compared: summary.compared,
      unavailable: summary.unavailable,
      over_threshold: summary.over,
      max_abs_diff: maxAbsDiff,
    },
    { onConflict: 'organization_id,provider' },
  );
  if (error) {
    if (isMissingTable(error)) return null;
    throw error;
  }
  return { provider: input.provider, runOn: input.today, ranAt, rows, summary, maxAbsDiff };
}

/** Los chequeos guardados (alias para quien sólo necesita leerlos). */
export const crosscheckRows = listCrosschecks;
