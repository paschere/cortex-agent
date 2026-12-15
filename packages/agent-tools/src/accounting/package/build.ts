import type { SupabaseClient } from '@supabase/supabase-js';
import { countOpenReviews } from '../../facts/reviews';
import { moneyText } from '../../ledger/shape';
import { readCartera } from '../../payments/cartera-read';
import { readDefaultTermDays } from '../../payments/terms';
import { monthlyMarkdown, readMonthlyPnl } from '../../statements/monthly';
import { readPromisedVsInvoiced } from '../promised/read';
import { reviewAccounting } from '../review/store';
import { type AccountingPackage, type PackageSection, composePackage, table } from './compose';

/**
 * Lee cada sección por separado (una que falla no tumba las demás) y arma el
 * paquete. Sólo lee.
 */

const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

const cop = (n: number, currency = 'COP') => moneyText(n, currency);

async function section(title: string, run: () => Promise<string>): Promise<PackageSection> {
  try {
    return { title, body: await run() };
  } catch (err) {
    return {
      title,
      body: null,
      error: err instanceof Error ? err.message.slice(0, 200) : 'falló la lectura',
    };
  }
}

async function carteraSection(db: SupabaseClient, today: string): Promise<string> {
  const term = await readDefaultTermDays(db).catch(() => null);
  const c = await readCartera(db, { today, ...(term ? { defaultTermDays: term } : {}) });
  const k = c.kpis;
  const lines = [
    `Por cobrar: **${cop(k.outstanding.value, c.currency)}** en ${k.outstanding.openInvoices} factura(s) abiertas. Vencido: **${cop(k.overdue.value, c.currency)}** (${k.overdue.invoices} factura(s)). Cobrado este mes: ${cop(k.collectedMonth.value, c.currency)}.${k.dso.value !== null ? ` Días promedio de cobro: ${k.dso.value}.` : ''}`,
    '',
    table(
      ['Antigüedad', 'Facturas', 'Saldo'],
      c.aging.map((a) => [a.label, String(a.count), cop(a.amount, c.currency)]),
    ),
  ];
  const top = [...c.clients].sort((a, b) => b.open - a.open).slice(0, 10);
  if (top.length)
    lines.push(
      '',
      'Los que más deben:',
      table(
        ['Cliente', 'Saldo', 'Vencido'],
        top.map((x) => [x.name, cop(x.open, c.currency), cop(x.overdue, c.currency)]),
      ),
    );
  return lines.join('\n');
}

async function payablesSection(db: SupabaseClient, today: string): Promise<string> {
  const { data, error } = await db
    .from('payable_invoices')
    .select('supplier_name, total, currency, due_date, status')
    .in('status', ['recibida', 'por_aprobar', 'aprobada', 'programada'])
    .limit(5000);
  if (error) throw error;
  const rows = ((data ?? []) as Array<Record<string, unknown>>).filter(
    (r) => String(r.currency ?? 'COP').toUpperCase() === 'COP',
  );
  if (!rows.length) return 'No hay facturas de proveedor pendientes de pago.';
  const total = rows.reduce((s, r) => s + (Number(r.total) || 0), 0);
  const overdue = rows.filter((r) => r.due_date && String(r.due_date) < today);
  const bySupplier = new Map<string, number>();
  for (const r of rows) {
    const name = String(r.supplier_name ?? 'Sin nombre');
    bySupplier.set(name, (bySupplier.get(name) ?? 0) + (Number(r.total) || 0));
  }
  const top = [...bySupplier].sort((a, b) => b[1] - a[1]).slice(0, 10);
  return [
    `Por pagar: **${cop(total)}** en ${rows.length} factura(s). Vencido: **${cop(overdue.reduce((s, r) => s + (Number(r.total) || 0), 0))}** (${overdue.length}). Esperan aprobación: ${rows.filter((r) => r.status === 'recibida' || r.status === 'por_aprobar').length}.`,
    '',
    table(
      ['Proveedor', 'Por pagar'],
      top.map(([name, amount]) => [name, cop(amount)]),
    ),
  ].join('\n');
}

async function reviewSection(db: SupabaseClient, today: string): Promise<string> {
  const [review, duplicates] = await Promise.all([
    reviewAccounting(db, { today }),
    countOpenReviews(db).catch(() => null),
  ]);
  const lines: string[] = [];
  if (duplicates)
    lines.push(
      `${duplicates} posible(s) duplicado(s) entre fuentes sin resolver: alguna cifra puede incluirlos dos veces.`,
    );
  if (!review.findings.length) lines.push('El revisor no encontró nada que revisar.');
  else {
    lines.push(`${review.findings.length} hallazgo(s) del revisor contable:`);
    for (const f of review.findings.slice(0, 12))
      lines.push(
        `- **${f.title}**${f.amount ? ` (${cop(f.amount, f.currency ?? 'COP')})` : ''}: ${f.detail} _${f.suggestion.text}_`,
      );
    if (review.findings.length > 12) lines.push(`- …y ${review.findings.length - 12} más.`);
  }
  if (review.partial)
    lines.push('La revisión es parcial: hay más datos de los que se leen de una vez.');
  return lines.join('\n');
}

async function promisedSection(db: SupabaseClient, today: string): Promise<string> {
  const r = await readPromisedVsInvoiced(db, { today });
  const gaps = r.parties.filter((p) => p.state !== 'al_dia');
  if (!r.parties.length)
    return 'No hay contratos de clientes con valor ni cotizaciones aceptadas para comparar.';
  if (!gaps.length)
    return 'Todos los clientes con contrato o cotización van al día en facturación.';
  return [
    `Falta por facturar: **${cop(r.totals.missing)}**.`,
    ...gaps.slice(0, 15).map((p) => `- ${p.sentence}`),
    '',
    '_Las facturas se atribuyen al cliente, no a un contrato en particular._',
  ].join('\n');
}

export async function buildAccountingPackage(
  db: SupabaseClient,
  opts: {
    company: string;
    today: string;
    viewerId: string | null;
    /** false = sin estado de resultados (consulta en vivo al programa contable, más lenta). */
    statements?: boolean;
  },
): Promise<AccountingPackage> {
  const [y, m] = opts.today.split('-').map(Number) as [number, number];
  const sections = await Promise.all([
    section('Cartera', () => carteraSection(db, opts.today)),
    section('Cuentas por pagar', () => payablesSection(db, opts.today)),
    ...(opts.statements === false
      ? []
      : [
          section(`Resultados de ${y}, mes a mes`, async () =>
            monthlyMarkdown(
              await readMonthlyPnl(db, {
                year: y,
                fromMonth: 1,
                throughMonth: m,
                today: opts.today,
                viewerId: opts.viewerId,
              }),
            ),
          ),
        ]),
    section('Contratado y cotizado vs facturado', () => promisedSection(db, opts.today)),
    section('Para revisar', () => reviewSection(db, opts.today)),
  ]);
  return composePackage({
    company: opts.company,
    periodLabel: `${MONTHS[m - 1]} de ${y}`,
    today: opts.today,
    sections,
  });
}
