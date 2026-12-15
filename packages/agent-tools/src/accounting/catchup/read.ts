import type { SupabaseClient } from '@supabase/supabase-js';
import { computeClose, listClosePeriods } from '../../close/store';
import { periodOf, shiftPeriod } from '../../close/shape';
import { enabledModules } from '../../modules/store';
import { overdueReceivableInvoices } from '../../payments/store';
import { listTaxObligations } from '../../tax/store';
import { crosscheckRows } from '../crosscheck/store';
import { describeRow } from '../crosscheck/compare';
import { providerName } from '../providers';
import { reviewAccounting } from '../review/store';
import { listAccountingConnections } from '../store';
import { buildCatchup } from './build';
import { addDays } from './dates';
import { buildRecommendations } from './recommend';
import type {
  CatchupClosePeriod,
  CatchupInput,
  CatchupPlan,
  CatchupStepKey,
  Recommendation,
  RecommendationInput,
} from './types';

/**
 * «PONER LA CONTABILIDAD AL DÍA», CON LA BASE. Sólo lee. Cada fuente va en su
 * propio intento: si una falla llega como `undefined` y el plan dice que no
 * pudo leerla, en vez de darla por resuelta.
 */

/** Cuántos meses completos hacia atrás se miran para cerrar. */
export const CLOSE_MONTHS = 3;

type Row = Record<string, unknown>;
const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const text = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

async function attempt<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch {
    return undefined;
  }
}

function copOnly(rows: Row[]): Row[] {
  return rows.filter((r) => (text(r.currency) || 'COP').toUpperCase() === 'COP');
}

async function bank(db: SupabaseClient, today: string): Promise<NonNullable<CatchupInput['bank']>> {
  const accounts = await db
    .from('ledger_accounts')
    .select('id, name, balance_at, balance_source')
    .eq('source_kind', 'bank')
    .limit(50);
  if (accounts.error) throw accounts.error;
  const out: NonNullable<CatchupInput['bank']>['accounts'] = [];
  for (const a of (accounts.data ?? []) as Row[]) {
    const last = await db
      .from('ledger_movements')
      .select('date')
      .eq('account_id', a.id as string)
      .eq('source_kind', 'bank')
      .order('date', { ascending: false })
      .limit(1);
    if (last.error) throw last.error;
    const moved = text(((last.data ?? []) as Row[])[0]?.date).slice(0, 10) || null;
    const said = a.balance_source === 'bank' && a.balance_at ? text(a.balance_at).slice(0, 10) : null;
    out.push({
      name: text(a.name),
      lastDate: [moved, said].filter((d): d is string => Boolean(d)).sort().pop() ?? null,
    });
  }
  // Abonos del banco sin factura (últimos 120 días).
  const reports = await db
    .from('payment_reports')
    .select('payment_id')
    .like('source_system', 'extracto %')
    .gte('paid_on', addDays(today, -120))
    .not('payment_id', 'is', null)
    .limit(3000);
  if (reports.error) throw reports.error;
  const ids = [...new Set(((reports.data ?? []) as Row[]).map((r) => text(r.payment_id)))];
  let count = 0;
  let amount = 0;
  for (let i = 0; i < ids.length; i += 200) {
    const pays = await db
      .from('payments')
      .select('id, amount')
      .in('id', ids.slice(i, i + 200))
      .in('state', ['reported', 'confirmed'])
      .is('invoice_number', null);
    if (pays.error) throw pays.error;
    for (const p of (pays.data ?? []) as Row[]) {
      count += 1;
      amount += num(p.amount);
    }
  }
  return { accounts: out, unmatched: { count, amount } };
}

async function uncategorized(db: SupabaseClient, today: string) {
  const { data, error } = await db
    .from('ledger_movements')
    .select('amount, currency, date')
    .gte('date', addDays(today, -365))
    .in('kind', ['income', 'expense'])
    .neq('status', 'cancelled')
    .is('duplicate_of', null)
    .is('excluded_reason', null)
    .is('category', null)
    .limit(5000);
  if (error) throw error;
  const byMonth = new Map<string, { count: number; amount: number }>();
  for (const r of copOnly((data ?? []) as Row[])) {
    const period = text(r.date).slice(0, 7);
    if (!period) continue;
    const cur = byMonth.get(period) ?? { count: 0, amount: 0 };
    cur.count += 1;
    cur.amount += Math.abs(num(r.amount));
    byMonth.set(period, cur);
  }
  return { byMonth: [...byMonth.entries()].map(([period, v]) => ({ period, ...v })) };
}

async function duplicates(db: SupabaseClient) {
  const { data, error } = await db
    .from('duplicate_reviews')
    .select('auto_merged')
    .eq('status', 'open')
    .limit(1000);
  if (error) throw error;
  const rows = (data ?? []) as Array<{ auto_merged: boolean }>;
  return { open: rows.length, countingTwice: rows.filter((r) => !r.auto_merged).length };
}

async function review(db: SupabaseClient, today: string) {
  const r = await reviewAccounting(db, { today });
  return {
    open: r.findings.length,
    high: r.findings.filter((f) => f.severity === 'alta').length,
    money: r.findings.reduce(
      (s, f) => ((f.currency ?? 'COP').toUpperCase() === 'COP' ? s + Math.abs(f.amount ?? 0) : s),
      0,
    ),
    topTitle: r.findings[0]?.title,
  };
}

/** Facturas de proveedor escritas a mano o por chat sin documento ni adjunto. */
async function unsupported(db: SupabaseClient, today: string) {
  const { data, error } = await db
    .from('payable_invoices')
    .select('total, currency, issue_date, evidence')
    .in('source', ['manual', 'chat'])
    .is('extraction_id', null)
    .neq('status', 'rechazada')
    .gte('issue_date', addDays(today, -365))
    .limit(2000);
  if (error) throw error;
  const rows = copOnly((data ?? []) as Row[]).filter((r) => {
    const files = (r.evidence as { files?: unknown[]; documentId?: unknown } | null) ?? {};
    return !(Array.isArray(files.files) && files.files.length > 0) && !files.documentId;
  });
  return {
    count: rows.length,
    amount: rows.reduce((s, r) => s + num(r.total), 0),
    oldestOn: rows.map((r) => text(r.issue_date).slice(0, 10)).sort()[0] ?? null,
  };
}

async function closeWindow(db: SupabaseClient, today: string) {
  const [periods, modulesOn] = await Promise.all([listClosePeriods(db, 24), enabledModules(db)]);
  const status = new Map(periods.map((p) => [p.period, p.status]));
  const lastClosed = periods.find((p) => p.status === 'cerrado')?.period ?? null;
  const out: CatchupClosePeriod[] = [];
  const current = periodOf(today);
  for (let i = CLOSE_MONTHS; i >= 1; i -= 1) {
    const period = shiftPeriod(current, -i);
    if (status.get(period) === 'cerrado') {
      out.push({ period, status: 'cerrado', ready: true, pending: 0, total: 0, missing: [] });
      continue;
    }
    const view = await computeClose(db, period, { modulesOn });
    out.push({
      period,
      status: view.status,
      ready: view.status !== 'cerrado' && view.pending === 0,
      pending: view.pending,
      total: view.progress.total,
      missing: view.tasks.filter((t) => !t.ready).map((t) => t.title),
    });
  }
  return { periods: out, lastClosed };
}

async function crosscheck(db: SupabaseClient) {
  const stored = (await crosscheckRows(db)).sort((a, b) => b.ranAt.localeCompare(a.ranAt));
  if (stored.length === 0) return undefined;
  const worst = stored.flatMap((s) =>
    s.summary.worst.map((r) => ({ r, name: providerName(s.provider) })),
  );
  const first = stored[0]!;
  return {
    programName: stored.map((s) => providerName(s.provider)).join(' y '),
    runOn: first.runOn,
    over: stored.reduce((n, s) => n + s.summary.over, 0),
    compared: stored.reduce((n, s) => n + s.summary.compared, 0),
    unavailable: stored.reduce((n, s) => n + s.summary.unavailable, 0),
    worst: worst
      .sort((a, b) => Math.abs(b.r.diff ?? 0) - Math.abs(a.r.diff ?? 0))
      .map((w) => describeRow(w.r, w.name)),
  };
}

async function payablesDue(db: SupabaseClient) {
  const { data, error } = await db
    .from('payable_invoices')
    .select('supplier_name, net_amount, total, due_date, currency')
    .in('status', ['recibida', 'por_aprobar', 'aprobada', 'programada'])
    .not('due_date', 'is', null)
    .order('due_date', { ascending: true })
    .limit(500);
  if (error) throw error;
  return copOnly((data ?? []) as Row[]).map((r) => ({
    supplier: text(r.supplier_name) || 'Un proveedor',
    amount: num(r.net_amount) || num(r.total),
    dueOn: text(r.due_date).slice(0, 10) || null,
  }));
}

export interface CatchupResult {
  plan: CatchupPlan;
  recommendations: Recommendation[];
  input: CatchupInput;
}

export async function loadCatchupInput(
  db: SupabaseClient,
  opts: { today: string },
): Promise<{ input: CatchupInput; rec: RecommendationInput }> {
  const { today } = opts;
  const modulesOn = await attempt(() => enabledModules(db));
  const off = (m: string) => (modulesOn ? !(modulesOn as ReadonlySet<string>).has(m) : false);
  const skip: CatchupStepKey[] = [];
  if (off('finance')) skip.push('uncategorized');
  if (off('payables')) skip.push('unsupported');
  if (off('accounting_close')) skip.push('close');

  const [programs, bankRead, unc, dup, rev, unsup, close, cc, overdue, payables, taxes] =
    await Promise.all([
      attempt(async () =>
        (await listAccountingConnections(db))
          .filter((c) => c.enabled)
          .map((c) => ({
            provider: c.provider as string,
            name: providerName(c.provider),
            lastRunAt: c.last_run_at,
            status: c.last_status,
            error: c.last_error,
          })),
      ),
      attempt(() => bank(db, today)),
      skip.includes('uncategorized') ? undefined : attempt(() => uncategorized(db, today)),
      attempt(() => duplicates(db)),
      attempt(() => review(db, today)),
      skip.includes('unsupported') ? undefined : attempt(() => unsupported(db, today)),
      skip.includes('close') ? undefined : attempt(() => closeWindow(db, today)),
      attempt(() => crosscheck(db)),
      attempt(() => overdueReceivableInvoices(db, { today })),
      skip.includes('unsupported') ? undefined : attempt(() => payablesDue(db)),
      attempt(() =>
        listTaxObligations(db, { statuses: ['pendiente'], from: addDays(today, -60), to: addDays(today, 15) }),
      ),
    ]);

  const input: CatchupInput = {
    today,
    skip,
    programs,
    bank: bankRead,
    uncategorized: unc,
    duplicates: dup,
    review: rev,
    unsupported: unsup,
    crosscheck: cc,
    close,
  };
  const rec: RecommendationInput = {
    today,
    overdue: overdue?.map((i) => ({
      client: i.counterparty?.trim() || 'Un cliente',
      balance: i.balance,
      daysOverdue: i.daysOverdue,
    })),
    payables,
    unsupported: unsup,
    taxes: taxes?.map((t) => ({ title: t.title, dueOn: t.dueDate })),
    crosscheck: cc ? { programName: cc.programName, over: cc.over, worst: cc.worst } : undefined,
    programs,
  };
  return { input, rec };
}

/** Lee todo y arma el plan y las recomendaciones. Sólo lee. */
export async function readCatchup(
  db: SupabaseClient,
  opts: { today: string },
): Promise<CatchupResult> {
  const { input, rec } = await loadCatchupInput(db, opts);
  return { plan: buildCatchup(input), recommendations: buildRecommendations(rec), input };
}
