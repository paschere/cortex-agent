import { partyNameKey, taxIdDigits } from '../../facts/identity';

/**
 * LO PROMETIDO CONTRA LO FACTURADO.
 *
 * Tres cosas dicen cuánto debería facturarse a un cliente: un contrato firmado
 * con valor, una cotización que el cliente aceptó y un pedido. Lo facturado
 * sale del programa contable. Aquí se cruzan POR CLIENTE, porque una factura
 * de Siigo no dice a qué contrato o cotización pertenece: lo que se puede
 * afirmar con certeza es «a este cliente se le prometió X desde tal fecha y se
 * le ha facturado Y desde entonces». Cuando la cotización se facturó desde
 * Cortex sí hay enlace directo (`invoiced`), y ése manda.
 *
 * Puro: recibe arreglos planos y no lee nada.
 */

/** Un contrato «mensual» se reconoce por su nota de valor. */
const MONTHLY = /\b(mes|mensual|mensuales|canon|mensualidad|cada mes|al mes)\b/i;
/** Menos que esto de diferencia no es una brecha: redondeos, retenciones, un anticipo. */
export const GAP_TOLERANCE_SHARE = 0.05;
export const GAP_TOLERANCE_AMOUNT = 50_000;
/** Una cotización aceptada hace menos de estos días todavía no es «sin facturar». */
export const QUOTE_GRACE_DAYS = 5;

export interface PromisedContract {
  id: string;
  title: string;
  clientId: string | null;
  partyName: string | null;
  taxId: string | null;
  value: number;
  currency: string;
  valueNote: string | null;
  startOn: string | null;
  endOn: string | null;
}

export interface PromisedQuote {
  id: string;
  /** «COT-12», «PED-4». */
  label: string;
  clientId: string | null;
  partyName: string;
  taxId: string | null;
  total: number;
  currency: string;
  /** Día en que el cliente la aceptó (o la fecha del pedido). */
  acceptedOn: string;
  /** Ya salió una factura desde este documento en Cortex. */
  invoiced: boolean;
}

export interface BilledInvoice {
  clientId: string | null;
  partyName: string | null;
  taxId: string | null;
  total: number;
  currency: string;
  issuedOn: string;
}

export type PromiseState =
  | 'al_dia' // facturado lo esperado (dentro de la tolerancia)
  | 'falta_facturar' // se esperaba más a la fecha
  | 'facturado_de_mas' // por encima de lo pactado
  | 'sin_referencia'; // contrato sin fechas: no se puede decir cuánto tocaba ya

export interface PromiseLine {
  kind: 'contrato' | 'cotizacion';
  id: string;
  label: string;
  /** Lo pactado en total (contrato: valor; mensual: valor por los meses corridos). */
  promised: number;
  /** Lo que ya tocaba facturar a hoy. */
  expected: number | null;
  since: string | null;
  monthly: boolean;
}

export interface PartyComparison {
  key: string;
  party: string;
  taxId: string | null;
  currency: string;
  lines: PromiseLine[];
  /** Todo lo pactado con este cliente. */
  promised: number;
  /** Suma de lo que ya tocaba facturar a hoy (líneas con referencia). */
  expected: number;
  /** Lo facturado a este cliente desde la primera fecha de sus líneas. */
  invoiced: number;
  since: string | null;
  /** expected − invoiced: positivo = falta facturar. */
  gap: number;
  state: PromiseState;
  sentence: string;
}

export interface PromisedResult {
  parties: PartyComparison[];
  totals: { expected: number; invoiced: number; missing: number; over: number };
  /** Cotizaciones aceptadas sin factura, de la más vieja a la más nueva. */
  quotesWaiting: Array<{
    label: string;
    party: string;
    total: number;
    currency: string;
    days: number;
  }>;
}

const DAY = 86_400_000;
const t = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
const daysBetween = (a: string, b: string) => Math.round((t(b) - t(a)) / DAY);

/** Meses corridos (los empezados cuentan): del 15 de enero al 14 de febrero es 1; al 15, 2. */
export function monthsStarted(from: string, to: string): number {
  if (to < from) return 0;
  const [fy, fm, fd] = from.slice(0, 10).split('-').map(Number) as [number, number, number];
  const [ty, tm, td] = to.slice(0, 10).split('-').map(Number) as [number, number, number];
  return (ty - fy) * 12 + (tm - fm) + (td >= fd ? 1 : 0);
}

function partyKey(p: { taxId: string | null; clientId: string | null; partyName: string | null }) {
  const nit = taxIdDigits(p.taxId);
  if (nit) return `nit:${nit}`;
  if (p.clientId) return `cli:${p.clientId}`;
  const name = partyNameKey(p.partyName);
  return name ? `nom:${name}` : null;
}

/** Lo que un contrato ya debería haber facturado a `today`. null = no se puede saber. */
export function contractExpected(
  c: Pick<PromisedContract, 'value' | 'valueNote' | 'startOn' | 'endOn'>,
  today: string,
): { expected: number | null; promised: number; monthly: boolean } {
  const monthly = MONTHLY.test(c.valueNote ?? '');
  if (!c.startOn) return { expected: null, promised: c.value, monthly };
  if (c.startOn > today) return { expected: 0, promised: c.value, monthly };
  const until = c.endOn && c.endOn < today ? c.endOn : today;
  if (monthly) {
    const months = monthsStarted(c.startOn, until);
    return { expected: c.value * months, promised: c.value * months, monthly };
  }
  // Valor total: ya terminó → todo; en curso con fecha de fin → la parte del tiempo corrido.
  if (c.endOn && c.endOn <= today) return { expected: c.value, promised: c.value, monthly };
  if (!c.endOn) return { expected: null, promised: c.value, monthly };
  const span = Math.max(1, daysBetween(c.startOn, c.endOn));
  const run = Math.min(span, Math.max(0, daysBetween(c.startOn, today)));
  return { expected: Math.round((c.value * run) / span), promised: c.value, monthly };
}

export function comparePromised(input: {
  contracts: readonly PromisedContract[];
  quotes: readonly PromisedQuote[];
  invoices: readonly BilledInvoice[];
  today: string;
  money: (n: number, currency: string) => string;
}): PromisedResult {
  const { today, money } = input;
  const byParty = new Map<
    string,
    { party: string; taxId: string | null; currency: string; lines: PromiseLine[] }
  >();
  const bucket = (key: string, party: string, taxId: string | null, currency: string) => {
    const k = `${key}|${currency}`;
    let b = byParty.get(k);
    if (!b) {
      b = { party, taxId: taxIdDigits(taxId), currency, lines: [] };
      byParty.set(k, b);
    }
    return b;
  };

  for (const c of input.contracts) {
    if (!(c.value > 0)) continue;
    const key = partyKey(c);
    if (!key) continue;
    const e = contractExpected(c, today);
    bucket(key, c.partyName ?? 'Sin nombre', c.taxId, c.currency.toUpperCase()).lines.push({
      kind: 'contrato',
      id: c.id,
      label: c.title,
      promised: e.promised,
      expected: e.expected,
      since: c.startOn,
      monthly: e.monthly,
    });
  }
  const quotesWaiting: PromisedResult['quotesWaiting'] = [];
  for (const q of input.quotes) {
    if (!(q.total > 0) || q.invoiced) continue;
    const key = partyKey(q);
    if (!key) continue;
    const days = daysBetween(q.acceptedOn, today);
    bucket(key, q.partyName, q.taxId, q.currency.toUpperCase()).lines.push({
      kind: 'cotizacion',
      id: q.id,
      label: q.label,
      promised: q.total,
      // Recién aceptada: todavía no toca.
      expected: days >= QUOTE_GRACE_DAYS ? q.total : 0,
      since: q.acceptedOn,
      monthly: false,
    });
    if (days >= QUOTE_GRACE_DAYS)
      quotesWaiting.push({
        label: q.label,
        party: q.partyName,
        total: q.total,
        currency: q.currency.toUpperCase(),
        days,
      });
  }

  const parties: PartyComparison[] = [];
  for (const [k, b] of byParty) {
    const key = k.slice(0, k.lastIndexOf('|'));
    const dated = b.lines.map((l) => l.since).filter((d): d is string => !!d);
    const since = dated.length ? dated.reduce((a, d) => (d < a ? d : a)) : null;
    const invoiced = input.invoices
      .filter(
        (i) =>
          i.currency.toUpperCase() === b.currency &&
          partyKey(i) === key &&
          (since === null || i.issuedOn >= since) &&
          i.issuedOn <= today,
      )
      .reduce((s, i) => s + i.total, 0);
    const known = b.lines.filter((l) => l.expected !== null);
    const expected = known.reduce((s, l) => s + (l.expected ?? 0), 0);
    const gap = Math.round(expected - invoiced);
    const tolerance = Math.max(GAP_TOLERANCE_AMOUNT, expected * GAP_TOLERANCE_SHARE);
    const promisedTotal = b.lines.reduce((s, l) => s + l.promised, 0);
    let state: PromiseState;
    if (!known.length) state = 'sin_referencia';
    else if (gap > tolerance) state = 'falta_facturar';
    // «De más» se mide contra TODO lo pactado, no contra lo corrido: facturar por adelantado no es un error.
    else if (invoiced - promisedTotal > tolerance && known.length === b.lines.length)
      state = 'facturado_de_mas';
    else state = 'al_dia';
    const from = since ? ` desde el ${since}` : '';
    const sentence =
      state === 'falta_facturar'
        ? `A ${b.party} ya tocaba facturarle ${money(expected, b.currency)}${from} y van ${money(invoiced, b.currency)}: faltan ${money(gap, b.currency)}.`
        : state === 'facturado_de_mas'
          ? `A ${b.party} se le han facturado ${money(invoiced, b.currency)}${from}, ${money(invoiced - promisedTotal, b.currency)} por encima de lo pactado (${money(promisedTotal, b.currency)}).`
          : state === 'sin_referencia'
            ? `${b.party} tiene ${money(promisedTotal, b.currency)} pactados pero el contrato no trae fechas: no se puede decir cuánto tocaba ya. Facturado: ${money(invoiced, b.currency)}.`
            : `${b.party} va al día: ${money(invoiced, b.currency)} facturados${from} contra ${money(expected, b.currency)} esperados.`;
    parties.push({
      key: k,
      party: b.party,
      taxId: b.taxId,
      currency: b.currency,
      lines: b.lines,
      promised: promisedTotal,
      expected,
      invoiced,
      since,
      gap,
      state,
      sentence,
    });
  }
  const rank: Record<PromiseState, number> = {
    falta_facturar: 0,
    facturado_de_mas: 1,
    sin_referencia: 2,
    al_dia: 3,
  };
  parties.sort(
    (a, b) =>
      rank[a.state] - rank[b.state] ||
      Math.abs(b.gap) - Math.abs(a.gap) ||
      (a.key < b.key ? -1 : 1),
  );
  quotesWaiting.sort((a, b) => b.days - a.days);
  const cop = parties.filter((p) => p.currency === 'COP');
  return {
    parties,
    quotesWaiting,
    totals: {
      expected: cop.reduce((s, p) => s + p.expected, 0),
      invoiced: cop.reduce((s, p) => s + p.invoiced, 0),
      missing: cop.filter((p) => p.state === 'falta_facturar').reduce((s, p) => s + p.gap, 0),
      over: cop
        .filter((p) => p.state === 'facturado_de_mas')
        .reduce((s, p) => s + (p.invoiced - p.promised), 0),
    },
  };
}
