/**
 * CORTEX CONTRA EL PROGRAMA CONTABLE, POR TOTALES (puro).
 *
 * Una vez al día se comparan, por periodo y tipo, los totales que tiene Cortex
 * con lo que reporta el programa contable (balance de prueba por tercero):
 *
 *   ventas     facturas emitidas en el mes (Cortex) frente a lo que se cargó a
 *              clientes en el mes (débitos de la 1305).
 *   compras    compras del mes (Cortex) frente a lo abonado a proveedores y
 *              costos por pagar en el mes (créditos de la 22xx).
 *   cartera    saldo abierto de las facturas por cobrar frente al saldo de la 1305.
 *   por_pagar  saldo abierto de las compras frente al saldo de la 22xx.
 *
 * Si el programa no entrega un total, la fila queda «no disponible»: nunca se
 * inventa. Ventas y compras se comparan con una tolerancia mayor porque el
 * asiento del programa va neto de retenciones y el documento va bruto.
 */

export const CROSSCHECK_KINDS = ['ventas', 'compras', 'cartera', 'por_pagar'] as const;
export type CrosscheckKind = (typeof CROSSCHECK_KINDS)[number];

export const CROSSCHECK_LABEL: Record<CrosscheckKind, string> = {
  ventas: 'Ventas facturadas',
  compras: 'Compras',
  cartera: 'Cartera',
  por_pagar: 'Por pagar',
};

export type CrosscheckStatus = 'ok' | 'diferencia' | 'no_disponible';

export interface CrosscheckInput {
  kind: CrosscheckKind;
  /** AAAA-MM. */
  period: string;
  /** Lo que tiene Cortex; null si no se pudo leer. */
  cortex: number | null;
  /** Lo que reporta el programa; null si no lo entrega. */
  program: number | null;
  /** Por qué no está disponible, o una aclaración de cómo se comparó. */
  note?: string;
}

export interface CrosscheckRow extends CrosscheckInput {
  /** cortex − programa, en pesos; null si falta alguno. */
  diff: number | null;
  status: CrosscheckStatus;
  /** Lo que se toleró para esta fila. */
  tolerance: number;
}

export interface Tolerance {
  abs: number;
  pct: number;
}

/** Cartera y por pagar deben cuadrar casi al peso; ventas y compras traen retenciones de por medio. */
export const TOLERANCE: Record<CrosscheckKind, Tolerance> = {
  cartera: { abs: 100_000, pct: 0.01 },
  por_pagar: { abs: 100_000, pct: 0.01 },
  ventas: { abs: 500_000, pct: 0.05 },
  compras: { abs: 500_000, pct: 0.05 },
};

const round2 = (n: number) => Math.round(n * 100) / 100;

export function toleranceFor(kind: CrosscheckKind, cortex: number, program: number): number {
  const t = TOLERANCE[kind];
  return Math.max(t.abs, t.pct * Math.max(Math.abs(cortex), Math.abs(program)));
}

export function compareTotals(inputs: readonly CrosscheckInput[]): CrosscheckRow[] {
  return inputs.map((i) => {
    if (i.cortex === null || i.program === null)
      return { ...i, diff: null, status: 'no_disponible' as const, tolerance: TOLERANCE[i.kind].abs };
    const diff = round2(i.cortex - i.program);
    const tolerance = toleranceFor(i.kind, i.cortex, i.program);
    return {
      ...i,
      diff,
      status: Math.abs(diff) > tolerance ? ('diferencia' as const) : ('ok' as const),
      tolerance,
    };
  });
}

export interface CrosscheckSummary {
  compared: number;
  unavailable: number;
  over: number;
  /** Las filas con diferencia, la mayor primero. */
  worst: CrosscheckRow[];
}

export function summarizeCrosscheck(rows: readonly CrosscheckRow[]): CrosscheckSummary {
  const over = rows
    .filter((r) => r.status === 'diferencia')
    .sort((a, b) => Math.abs(b.diff ?? 0) - Math.abs(a.diff ?? 0));
  return {
    compared: rows.filter((r) => r.status !== 'no_disponible').length,
    unavailable: rows.filter((r) => r.status === 'no_disponible').length,
    over: over.length,
    worst: over,
  };
}

export function copFull(n: number): string {
  const sign = n < 0 ? '-' : '';
  return `${sign}$ ${Math.round(Math.abs(n)).toLocaleString('es-CO')}`;
}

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

export function monthLabel(period: string): string {
  const m = Number(period.slice(5, 7));
  return `${MONTHS[m - 1] ?? period} ${period.slice(0, 4)}`;
}

/** Una frase por fila con diferencia: «Cartera: Cortex $ 10 vs Siigo $ 8 (+$ 2)». */
export function describeRow(row: CrosscheckRow, programName: string): string {
  const when = row.kind === 'cartera' || row.kind === 'por_pagar' ? '' : ` de ${monthLabel(row.period)}`;
  const diff = row.diff ?? 0;
  return `${CROSSCHECK_LABEL[row.kind]}${when}: Cortex ${copFull(row.cortex ?? 0)} contra ${programName} ${copFull(row.program ?? 0)} (${diff > 0 ? '+' : ''}${copFull(diff)})`;
}

// ---------------------------------------------------------------------------
// De filas del balance de prueba por tercero a totales por mes
// ---------------------------------------------------------------------------

/** Una fila de «saldos por tercero» (la tabla `<programa>_saldos_terceros`). */
export interface PartyBalanceValue {
  periodo?: unknown;
  cuenta?: unknown;
  debito?: unknown;
  credito?: unknown;
  saldo_final?: unknown;
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const text = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

export interface PartyTotals {
  /** Los meses que el programa entregó para esas cuentas. */
  periods: string[];
  debit: Map<string, number>;
  credit: Map<string, number>;
  /** Suma neta del saldo final por mes (débito positivo). */
  closing: Map<string, number>;
}

/** Suma por mes las cuentas que empiezan por alguno de los prefijos. */
export function partyTotals(
  rows: readonly PartyBalanceValue[],
  prefixes: readonly string[],
): PartyTotals {
  const debit = new Map<string, number>();
  const credit = new Map<string, number>();
  const closing = new Map<string, number>();
  for (const r of rows) {
    const cuenta = text(r.cuenta);
    const periodo = text(r.periodo).slice(0, 7);
    if (!periodo || !prefixes.some((p) => cuenta.startsWith(p))) continue;
    debit.set(periodo, (debit.get(periodo) ?? 0) + num(r.debito));
    credit.set(periodo, (credit.get(periodo) ?? 0) + num(r.credito));
    closing.set(periodo, (closing.get(periodo) ?? 0) + num(r.saldo_final));
  }
  return { periods: [...closing.keys()].sort(), debit, credit, closing };
}

export interface BuildInput {
  /** «Siigo», para las notas. */
  programName: string;
  today: string;
  /** Meses a comparar en ventas y compras (los últimos N, el actual incluido). */
  months: string[];
  receivables: PartyTotals | null;
  payables: PartyTotals | null;
  cortex: {
    salesByMonth: Map<string, number> | null;
    purchasesByMonth: Map<string, number> | null;
    receivableBalance: number | null;
    payableBalance: number | null;
  };
}

/** Arma las filas a comparar. Lo que el programa no dio queda null con su motivo. */
export function buildCrosscheckInputs(b: BuildInput): CrosscheckInput[] {
  const out: CrosscheckInput[] = [];
  const current = b.today.slice(0, 7);
  const missing = (what: string) => `${b.programName} no entregó ${what}.`;
  const monthly = (
    kind: 'ventas' | 'compras',
    side: PartyTotals | null,
    pick: 'debit' | 'credit',
    cortex: Map<string, number> | null,
    what: string,
    asiento: string,
  ) => {
    for (const period of b.months) {
      const has = side?.periods.includes(period) ?? false;
      out.push({
        kind,
        period,
        cortex: cortex ? (cortex.get(period) ?? 0) : null,
        program: side && has ? (side[pick].get(period) ?? 0) : null,
        note: side && has ? asiento : missing(what),
      });
    }
  };
  monthly(
    'ventas',
    b.receivables,
    'debit',
    b.cortex.salesByMonth,
    'los saldos de clientes (1305)',
    'Se compara con lo cargado a clientes en el mes; el programa va neto de retenciones.',
  );
  monthly(
    'compras',
    b.payables,
    'credit',
    b.cortex.purchasesByMonth,
    'los saldos de proveedores (22xx)',
    'Se compara con lo abonado a proveedores y costos por pagar en el mes; el programa va neto de retenciones.',
  );
  const balance = (
    kind: 'cartera' | 'por_pagar',
    side: PartyTotals | null,
    cortex: number | null,
    what: string,
  ) => {
    const last = side?.periods.at(-1) ?? null;
    if (!side || !last)
      return out.push({ kind, period: current, cortex, program: null, note: missing(what) });
    if (last !== current)
      return out.push({
        kind,
        period: last,
        cortex,
        program: null,
        note: `${b.programName} todavía no entrega ${monthLabel(current)}: su último saldo es de ${monthLabel(last)}.`,
      });
    const raw = side.closing.get(last) ?? 0;
    out.push({
      kind,
      period: last,
      cortex,
      // Un pasivo puede venir con signo negativo según cómo exporte el programa: se compara el valor.
      program: round2(Math.abs(raw)),
      note: `Saldo de ${monthLabel(last)} en ${b.programName}.`,
    });
  };
  balance('cartera', b.receivables, b.cortex.receivableBalance, 'los saldos de clientes (1305)');
  balance('por_pagar', b.payables, b.cortex.payableBalance, 'los saldos de proveedores (22xx)');
  return out;
}

/** Los últimos `n` meses, el de `today` incluido, del más viejo al más nuevo. */
export function lastMonths(today: string, n: number): string[] {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1;
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    out.push(new Date(Date.UTC(y, m - i, 1)).toISOString().slice(0, 7));
  }
  return out;
}
