import type { SupabaseClient } from '@supabase/supabase-js';
import type { ReportTable } from '../../apps/automations/report';
import { countOpenReviews } from '../../facts/reviews';
import { formatDay } from '../../format/display';
import { moneyText } from '../../ledger/shape';
import { readCartera } from '../../payments/cartera-read';
import { readDefaultTermDays } from '../../payments/terms';
import { readMonthlyPnl, sumRows } from '../../statements/monthly';
import { readPromisedVsInvoiced } from '../promised/read';
import { reviewAccounting } from '../review/store';
import {
  ACCOUNTING_REPORT_INFO,
  type AccountingReportDoc,
  type AccountingReportId,
  type ReportSection,
  periodLabel,
  shortMonth,
} from './types';

/**
 * Lee cada sección por separado (una que falla no tumba las demás) y devuelve
 * el documento. Sólo lee. Las cifras salen de las MISMAS lecturas que las
 * pantallas (`readCartera`, `readMonthlyPnl`, …): un reporte nunca puede decir
 * otra cosa que la pantalla.
 */

const cop = (n: number, currency = 'COP') => moneyText(n, currency);
const PDF_ROWS = 400;

export interface ReadReportOptions {
  company: string;
  today: string;
  viewerId: string | null;
}

async function carteraSection(
  db: SupabaseClient,
  today: string,
  detail: boolean,
): Promise<ReportSection> {
  // El mismo plazo por defecto que usa la pantalla de Cartera: sin él, las facturas
  // que el programa contable trae sin plazo salen «Sin plazo» y nunca vencidas.
  const term = await readDefaultTermDays(db).catch(() => null);
  const c = await readCartera(db, { today, ...(term ? { defaultTermDays: term } : {}) });
  const k = c.kpis;
  const clients = [...c.clients].filter((x) => x.open > 0).sort((a, b) => b.open - a.open);
  const tables: ReportTable[] = [
    {
      title: 'Antigüedad de la cartera',
      columns: [
        { label: 'Antigüedad', kind: 'text' },
        { label: 'Facturas', kind: 'count' },
        { label: 'Saldo', kind: 'money' },
      ],
      rows: c.aging.map((a) => [a.label, a.count, a.amount]),
      totals: [
        'Total',
        c.aging.reduce((s, a) => s + a.count, 0),
        c.aging.reduce((s, a) => s + a.amount, 0),
      ],
    },
    {
      title: detail ? 'Saldo por cliente' : 'Los que más deben',
      columns: [
        { label: 'Cliente', kind: 'text' },
        { label: 'Facturas', kind: 'count' },
        { label: 'Saldo', kind: 'money' },
        { label: 'Vencido', kind: 'money' },
      ],
      rows: (detail ? clients : clients.slice(0, 10)).map((x) => [
        x.name,
        x.openInvoices,
        x.open,
        x.overdue,
      ]),
      ...(detail
        ? {
            totals: [
              'Total',
              clients.reduce((s, x) => s + x.openInvoices, 0),
              clients.reduce((s, x) => s + x.open, 0),
              clients.reduce((s, x) => s + x.overdue, 0),
            ],
          }
        : {}),
    },
  ];
  const notes: string[] = [];
  if (detail) {
    const open = c.invoices
      .filter((i) => i.balance > 0)
      .sort((a, b) => (b.daysOverdue ?? -99999) - (a.daysOverdue ?? -99999));
    tables.push({
      title: 'Facturas abiertas',
      columns: [
        { label: 'Factura', kind: 'text' },
        { label: 'Cliente', kind: 'text' },
        { label: 'Emitida', kind: 'text' },
        { label: 'Vence', kind: 'text' },
        { label: 'Días vencida', kind: 'count' },
        { label: 'Saldo', kind: 'money' },
      ],
      rows: open.map((i) => [
        i.docNumber,
        i.clientName,
        formatDay(i.issuedOn),
        i.dueOn
          ? `${formatDay(i.dueOn)}${i.dueBasis === 'plazo_supuesto' ? ' *' : ''}`
          : 'Sin plazo',
        i.daysOverdue !== null && i.daysOverdue > 0 ? i.daysOverdue : null,
        i.balance,
      ]),
      totals: ['Total', '', '', '', null, open.reduce((s, i) => s + i.balance, 0)],
    });
  }
  if (detail && c.invoices.some((i) => i.balance > 0 && i.dueBasis === 'plazo_supuesto'))
    notes.push(
      `* Factura sin plazo en el programa contable: vence a los ${term} días de emitida, el plazo por defecto de la empresa.`,
    );
  if (c.currency !== 'COP') notes.push(`Las cifras de cartera están en ${c.currency}.`);
  return {
    title: 'Cartera',
    kpis: [
      {
        label: 'Por cobrar',
        value: cop(k.outstanding.value, c.currency),
        note: `${k.outstanding.openInvoices} factura(s) abiertas`,
      },
      {
        label: 'Vencido',
        value: cop(k.overdue.value, c.currency),
        note: `${k.overdue.invoices} factura(s)`,
        ...(k.overdue.value > 0 ? { tone: 'bad' as const } : {}),
      },
      { label: 'Cobrado este mes', value: cop(k.collectedMonth.value, c.currency) },
      {
        label: 'Días promedio de cobro',
        value: k.dso.value !== null ? `${k.dso.value} días` : 'Sin dato',
      },
    ],
    lead: [],
    tables,
    notes,
  };
}

const PAYABLE_STATUS: Record<string, string> = {
  recibida: 'Recibida',
  por_aprobar: 'Por aprobar',
  aprobada: 'Aprobada',
  programada: 'Programada',
};

async function payablesSection(
  db: SupabaseClient,
  today: string,
  detail: boolean,
): Promise<ReportSection> {
  const { data, error } = await db
    .from('payable_invoices')
    .select('supplier_name, doc_number, total, currency, issue_date, due_date, status')
    .in('status', ['recibida', 'por_aprobar', 'aprobada', 'programada'])
    .limit(5000);
  if (error) throw error;
  const all = (data ?? []) as Array<Record<string, unknown>>;
  const rows = all.filter((r) => String(r.currency ?? 'COP').toUpperCase() === 'COP');
  const other = all.length - rows.length;
  const num = (r: Record<string, unknown>) => Number(r.total) || 0;
  const total = rows.reduce((s, r) => s + num(r), 0);
  const overdue = rows.filter((r) => r.due_date && String(r.due_date) < today);
  const waiting = rows.filter((r) => r.status === 'recibida' || r.status === 'por_aprobar');
  const bySupplier = new Map<string, { n: number; total: number; overdue: number }>();
  for (const r of rows) {
    const name = String(r.supplier_name ?? 'Sin nombre');
    const cur = bySupplier.get(name) ?? { n: 0, total: 0, overdue: 0 };
    cur.n += 1;
    cur.total += num(r);
    if (r.due_date && String(r.due_date) < today) cur.overdue += num(r);
    bySupplier.set(name, cur);
  }
  const suppliers = [...bySupplier].sort((a, b) => b[1].total - a[1].total);
  const tables: ReportTable[] = [];
  if (rows.length) {
    tables.push({
      title: detail ? 'Por proveedor' : 'A quién más se le debe',
      columns: [
        { label: 'Proveedor', kind: 'text' },
        { label: 'Facturas', kind: 'count' },
        { label: 'Por pagar', kind: 'money' },
        { label: 'Vencido', kind: 'money' },
      ],
      rows: (detail ? suppliers : suppliers.slice(0, 10)).map(([name, v]) => [
        name,
        v.n,
        v.total,
        v.overdue,
      ]),
      ...(detail
        ? { totals: ['Total', rows.length, total, overdue.reduce((s, r) => s + num(r), 0)] }
        : {}),
    });
    if (detail)
      tables.push({
        title: 'Facturas pendientes',
        columns: [
          { label: 'Factura', kind: 'text' },
          { label: 'Proveedor', kind: 'text' },
          { label: 'Emitida', kind: 'text' },
          { label: 'Vence', kind: 'text' },
          { label: 'Estado', kind: 'text' },
          { label: 'Total', kind: 'money' },
        ],
        rows: [...rows]
          .sort((a, b) => String(a.due_date ?? '9999').localeCompare(String(b.due_date ?? '9999')))
          .map((r) => [
            String(r.doc_number ?? ''),
            String(r.supplier_name ?? 'Sin nombre'),
            r.issue_date ? formatDay(String(r.issue_date)) : '',
            r.due_date ? formatDay(String(r.due_date)) : 'Sin plazo',
            PAYABLE_STATUS[String(r.status)] ?? String(r.status),
            num(r),
          ]),
        totals: ['Total', '', '', '', '', total],
      });
  }
  return {
    title: 'Cuentas por pagar',
    kpis: [
      { label: 'Por pagar', value: cop(total), note: `${rows.length} factura(s)` },
      {
        label: 'Vencido',
        value: cop(overdue.reduce((s, r) => s + num(r), 0)),
        note: `${overdue.length} factura(s)`,
        ...(overdue.length ? { tone: 'bad' as const } : {}),
      },
      { label: 'Esperan aprobación', value: String(waiting.length) },
    ],
    lead: rows.length ? [] : ['No hay facturas de proveedor pendientes de pago.'],
    tables,
    notes: other
      ? [`${other} factura(s) en otra moneda no entran en estos totales, que van en pesos.`]
      : [],
  };
}

async function resultsSection(
  db: SupabaseClient,
  today: string,
  viewerId: string | null,
): Promise<ReportSection> {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const r = await readMonthlyPnl(db, { year: y, fromMonth: 1, throughMonth: m, today, viewerId });
  const title = `Estado de resultados de ${y}`;
  if (!r.rows.length)
    return {
      title,
      kpis: [],
      lead: [
        r.provider
          ? 'El programa contable no devolvió resultados para este año.'
          : 'No hay un programa contable conectado: sin él no hay estado de resultados.',
      ],
      tables: [],
      notes: r.errors.slice(0, 3),
    };
  const sum = sumRows(r.rows);
  const line = (x: (typeof r.rows)[number], label: string) => [
    label,
    x.revenue,
    x.costOfSales,
    x.grossProfit,
    x.operatingExpenses,
    x.operatingIncome,
    x.nonOperating,
    x.incomeTax,
    x.netIncome,
  ];
  const notes: string[] = [];
  if (r.rows.some((x) => x.inProgress))
    notes.push('Los meses marcados «en curso» todavía no cierran: sus cifras van a cambiar.');
  if (r.missing.length)
    notes.push(
      `No se pudo leer: ${r.missing.map(shortMonth).join(', ')}. El total no los incluye.`,
    );
  const margin = sum.revenue > 0 ? Math.round((sum.netIncome / sum.revenue) * 1000) / 10 : null;
  return {
    title,
    kpis: [
      { label: 'Ingresos del año', value: cop(sum.revenue) },
      { label: 'Utilidad bruta', value: cop(sum.grossProfit) },
      { label: 'Utilidad operacional', value: cop(sum.operatingIncome) },
      {
        label: 'Utilidad neta',
        value: cop(sum.netIncome),
        ...(margin !== null ? { note: `${margin.toLocaleString('es-CO')} % de los ingresos` } : {}),
        tone: sum.netIncome < 0 ? 'bad' : 'good',
      },
    ],
    lead: [],
    tables: [
      {
        title: 'Mes a mes',
        columns: [
          { label: 'Mes', kind: 'text' },
          { label: 'Ingresos', kind: 'money' },
          { label: 'Costo de ventas', kind: 'money' },
          { label: 'Utilidad bruta', kind: 'money' },
          { label: 'Gastos operac.', kind: 'money' },
          { label: 'Utilidad operac.', kind: 'money' },
          { label: 'No operac.', kind: 'money' },
          { label: 'Impuesto', kind: 'money' },
          { label: 'Utilidad neta', kind: 'money' },
        ],
        rows: r.rows.map((x) =>
          line(x, `${shortMonth(x.month)}${x.inProgress ? ' (en curso)' : ''}`),
        ),
        totals: line(sum, 'Total'),
      },
    ],
    notes,
  };
}

const PROMISE_STATE: Record<string, string> = {
  al_dia: 'Al día',
  falta_facturar: 'Falta facturar',
  facturado_de_mas: 'Facturado de más',
  sin_referencia: 'Sin fechas',
};

async function promisedSection(db: SupabaseClient, today: string): Promise<ReportSection> {
  const r = await readPromisedVsInvoiced(db, { today });
  const title = 'Contratado y cotizado vs facturado';
  if (!r.parties.length)
    return {
      title,
      kpis: [],
      lead: ['No hay contratos de clientes con valor ni cotizaciones aceptadas para comparar.'],
      tables: [],
      notes: [],
    };
  const parties = [...r.parties].sort((a, b) => b.gap - a.gap);
  const tables: ReportTable[] = [
    {
      title: 'Por cliente',
      columns: [
        { label: 'Cliente', kind: 'text' },
        { label: 'Pactado', kind: 'money' },
        { label: 'Tocaba a hoy', kind: 'money' },
        { label: 'Facturado', kind: 'money' },
        { label: 'Falta facturar', kind: 'money' },
        { label: 'Estado', kind: 'text' },
      ],
      rows: parties.map((p) => [
        p.party,
        p.promised,
        p.expected,
        p.invoiced,
        p.gap > 0 ? p.gap : 0,
        PROMISE_STATE[p.state] ?? p.state,
      ]),
      totals: ['Total', null, r.totals.expected, r.totals.invoiced, r.totals.missing, ''],
    },
  ];
  if (r.quotesWaiting.length)
    tables.push({
      title: 'Cotizaciones aceptadas sin factura',
      columns: [
        { label: 'Cotización', kind: 'text' },
        { label: 'Cliente', kind: 'text' },
        { label: 'Valor', kind: 'money' },
        { label: 'Días esperando', kind: 'count' },
      ],
      rows: r.quotesWaiting.map((q) => [q.label, q.party, q.total, q.days]),
    });
  const notes = ['Las facturas se atribuyen al cliente, no a un contrato en particular.'];
  if (r.partial)
    notes.push('Hay más facturas de las que se leen de una vez: lo facturado puede estar corto.');
  return {
    title,
    kpis: [
      { label: 'Ya tocaba facturar', value: cop(r.totals.expected) },
      { label: 'Facturado', value: cop(r.totals.invoiced) },
      {
        label: 'Falta por facturar',
        value: cop(r.totals.missing),
        ...(r.totals.missing > 0 ? { tone: 'bad' as const } : { tone: 'good' as const }),
      },
    ],
    lead: [],
    tables,
    notes,
  };
}

const SEVERITY: Record<string, string> = { alta: 'Alta', media: 'Media', baja: 'Baja' };

async function reviewSection(db: SupabaseClient, today: string): Promise<ReportSection> {
  const [review, duplicates] = await Promise.all([
    reviewAccounting(db, { today }),
    countOpenReviews(db).catch(() => null),
  ]);
  const money = review.findings.reduce(
    (s, f) => s + ((f.currency ?? 'COP') === 'COP' ? (f.amount ?? 0) : 0),
    0,
  );
  const high = review.findings.filter((f) => f.severity === 'alta').length;
  const notes: string[] = [];
  if (review.partial)
    notes.push('La revisión es parcial: hay más datos de los que se leen de una vez.');
  return {
    title: 'Para revisar',
    kpis: [
      {
        label: 'Hallazgos',
        value: String(review.findings.length),
        ...(high ? { note: `${high} de gravedad alta`, tone: 'bad' as const } : {}),
      },
      { label: 'Plata en juego', value: cop(money) },
      {
        label: 'Posibles duplicados',
        value: duplicates === null ? 'Sin dato' : String(duplicates),
        ...(duplicates ? { tone: 'bad' as const } : {}),
      },
    ],
    lead: [
      ...(duplicates
        ? [
            `${duplicates} posible(s) duplicado(s) entre fuentes sin resolver: alguna cifra puede incluirlos dos veces.`,
          ]
        : []),
      ...(review.findings.length ? [] : ['El revisor no encontró nada que revisar.']),
    ],
    tables: review.findings.length
      ? [
          {
            title: 'Hallazgos del revisor',
            columns: [
              { label: 'Gravedad', kind: 'text' },
              { label: 'Qué', kind: 'text' },
              { label: 'Detalle', kind: 'text' },
              { label: 'Monto', kind: 'money' },
              { label: 'Qué hacer', kind: 'text' },
            ],
            rows: review.findings.map((f) => [
              SEVERITY[f.severity] ?? f.severity,
              f.title,
              f.detail,
              f.amount ?? null,
              f.suggestion.text,
            ]),
          },
        ]
      : [],
    notes,
  };
}

async function safe(title: string, run: () => Promise<ReportSection>): Promise<ReportSection> {
  try {
    return await run();
  } catch (err) {
    return {
      title,
      kpis: [],
      lead: [],
      tables: [],
      notes: [],
      error: err instanceof Error ? err.message.slice(0, 200) : 'falló la lectura',
    };
  }
}

export async function readAccountingReport(
  db: SupabaseClient,
  id: AccountingReportId,
  opts: ReadReportOptions,
): Promise<AccountingReportDoc> {
  const { today } = opts;
  const all = id === 'paquete';
  const detail = !all;
  const want = (x: AccountingReportId) => all || id === x;
  const sections = await Promise.all([
    ...(want('cartera') ? [safe('Cartera', () => carteraSection(db, today, detail))] : []),
    ...(want('por-pagar')
      ? [safe('Cuentas por pagar', () => payablesSection(db, today, detail))]
      : []),
    ...(want('resultados')
      ? [safe('Estado de resultados', () => resultsSection(db, today, opts.viewerId))]
      : []),
    ...(want('por-facturar')
      ? [safe('Contratado y cotizado vs facturado', () => promisedSection(db, today))]
      : []),
    ...(want('revision') ? [safe('Para revisar', () => reviewSection(db, today))] : []),
  ]);
  return {
    id,
    title: ACCOUNTING_REPORT_INFO[id].title,
    company: opts.company,
    periodLabel: periodLabel(today),
    today,
    sections,
    missing: sections.filter((s) => s.error).map((s) => s.title),
  };
}

/** Las tablas para el Excel: una hoja «Resumen» con los indicadores y luego cada tabla. */
export function reportTables(doc: AccountingReportDoc): ReportTable[] {
  const many = doc.sections.length > 1;
  const summary: ReportTable = {
    title: 'Resumen',
    columns: [
      { label: 'Sección', kind: 'text' },
      { label: 'Indicador', kind: 'text' },
      { label: 'Valor', kind: 'text' },
      { label: 'Nota', kind: 'text' },
    ],
    rows: doc.sections.flatMap((s) =>
      s.error
        ? [[s.title, 'No se pudo leer', s.error, '']]
        : s.kpis.map((k) => [s.title, k.label, k.value, k.note ?? '']),
    ),
  };
  return [
    summary,
    ...doc.sections.flatMap((s) =>
      s.tables.map((t) => ({ ...t, title: many ? `${s.title} - ${t.title}` : t.title })),
    ),
  ];
}

/** El reporte en pocas líneas de texto (cuerpo de un correo, respuesta del chat). */
export function reportSummary(doc: AccountingReportDoc): string {
  const out: string[] = [];
  for (const s of doc.sections) {
    if (s.error) {
      out.push(`${s.title}: no se pudo leer (${s.error}).`);
      continue;
    }
    const kpis = s.kpis.map((k) => `${k.label}: ${k.value}`).join(' · ');
    out.push(`${s.title}: ${[kpis, ...s.lead].filter(Boolean).join(' ')}`);
  }
  return out.join('\n');
}

export { PDF_ROWS };
