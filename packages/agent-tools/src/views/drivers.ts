import { formatCompactMoney, formatNumber, formatPercent } from '../format/display';

/**
 * QUÉ CAMBIÓ Y POR QUÉ, EN ESPAÑOL CLARO (puro).
 *
 * `compareFacts` (pulse-history.ts) ya dice «las ventas subieron $ X desde
 * ayer». Lo que nadie decía es POR QUÉ: qué cliente, qué producto, qué sede
 * movió la cifra. Este módulo toma el mismo total partido por una dimensión en
 * dos periodos y lo descompone:
 *
 *   «Ventas subieron $ 12.400.000 (12,5 %) frente a noviembre, hasta
 *    $ 111.600.000. Lo que más empujó: Acme, $ 8.000.000 más (65 % del cambio),
 *    y Beta, que es nuevo, con $ 3.000.000. En contra: Gamma bajó $ 1.200.000.»
 *
 * Además de las frases devuelve los pasos de una cascada (`waterfall`): de
 * dónde se partió, cuánto sumó o restó cada causa, y adónde se llegó, para
 * dibujarla sin recalcular nada.
 *
 * Reglas:
 *   · Cada cifra sale de las filas recibidas; nada se estima ni se redondea
 *     antes de sumar. La suma de los pasos de la cascada es exactamente el
 *     total final.
 *   · Pesos completos; sólo desde mil millones se abrevia.
 *   · «Empujó» son las causas en la dirección del cambio; «en contra», las que
 *     fueron al revés. Si el total casi no se movió pero por dentro sí, se dice
 *     así: es la historia más interesante y la que un total esconde.
 *   · Si una sola causa explica casi todo (≥ 80 %), se nombra como tal.
 */

export type ChangeFormat = 'money' | 'number' | 'percent';

export interface ChangeValue {
  /** El miembro de la dimensión: «Acme», «Bogotá», «Tornillo 3/8». */
  key: string;
  value: number;
}

export interface ExplainChangeInput {
  /** Cómo se llama la cifra: «Ventas», «Gastos», «Pedidos». */
  metric: string;
  /** ¿Concuerda en plural («Ventas subieron»)? Por defecto, si la primera palabra termina en «s». */
  metricIsPlural?: boolean;
  /** Qué es cada fila: «cliente», «producto», «sede». Para frases como «un cliente nuevo». */
  dimension?: string;
  /** Su plural, si no es el de agregar «s» o «es»: «ciudades». */
  dimensionPlural?: string;
  current: ChangeValue[];
  previous: ChangeValue[];
  /** «frente a noviembre», «frente a la semana pasada». */
  versus?: string;
  format?: ChangeFormat;
  currency?: string;
  /** Si subir es bueno (ventas) o malo (gastos). Por defecto, subir es bueno. */
  goodWhen?: 'up' | 'down';
  /** Cuántas causas se nombran por lado. */
  maxDrivers?: number;
  /** Bajo esta fracción del total anterior, el total «casi no se movió». */
  flatThreshold?: number;
}

export type DriverKind = 'nuevo' | 'perdido' | 'subio' | 'bajo';

export interface ChangeDriver {
  key: string;
  previous: number;
  current: number;
  delta: number;
  /** Fracción del cambio total que explica (con signo). null si el total no cambió. */
  share: number | null;
  kind: DriverKind;
  /** ¿Va en la dirección del cambio total? */
  pushes: boolean;
}

export interface WaterfallStep {
  label: string;
  /** 'start' y 'end' son totales; 'delta' suma o resta. */
  kind: 'start' | 'delta' | 'end';
  value: number;
  /** Para dibujar: dónde empieza y dónde termina la barra. */
  from: number;
  to: number;
  /** La cifra ya escrita: total entero, o el cambio con signo («+ $ 8.000.000»). */
  display: string;
}

export interface ChangeStory {
  metric: string;
  previousTotal: number;
  currentTotal: number;
  delta: number;
  /** Cambio relativo (12,5 = 12,5 %); null si el anterior era cero. */
  pct: number | null;
  direction: 'up' | 'down' | 'flat';
  tone: 'good' | 'bad' | 'neutral';
  drivers: ChangeDriver[];
  pushing: ChangeDriver[];
  against: ChangeDriver[];
  /** Lo que no se nombró, sumado. */
  rest: { count: number; delta: number };
  /** ¿Una sola causa explica casi todo? */
  concentrated: ChangeDriver | null;
  headline: string;
  sentences: string[];
  text: string;
  waterfall: WaterfallStep[];
}

const DEFAULT_MAX_DRIVERS = 3;
const DEFAULT_FLAT = 0.005;
const CONCENTRATION = 0.8;
const EPS = 1e-9;

function fmt(n: number, format: ChangeFormat, currency: string): string {
  if (format === 'money') return formatCompactMoney(n, currency);
  if (format === 'percent') return formatPercent(n);
  return formatNumber(n);
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Suma por llave, sin perder ni duplicar: dos filas «Acme» son un solo Acme. */
export function totalsByKey(rows: ChangeValue[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    if (!Number.isFinite(r.value)) continue;
    const key = String(r.key ?? '').trim() || 'Sin dato';
    out.set(key, (out.get(key) ?? 0) + r.value);
  }
  return out;
}

/**
 * Filas sueltas (de un registrador o una fuente) a valores por dimensión: el
 * puente entre «las filas de diciembre» y `explainChange`.
 */
export function groupForChange<T>(
  rows: T[],
  key: (row: T) => unknown,
  value: (row: T) => unknown,
): ChangeValue[] {
  const out: ChangeValue[] = [];
  for (const r of rows) {
    const raw = value(r);
    const n = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(n)) continue;
    const k = key(r);
    out.push({ key: k === null || k === undefined || k === '' ? 'Sin dato' : String(k), value: n });
  }
  return out;
}

function sum(m: Map<string, number>): number {
  let s = 0;
  for (const v of m.values()) s += v;
  return s;
}

function joinAnd(parts: string[]): string {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}`;
}

export function explainChange(input: ExplainChangeInput): ChangeStory {
  const format = input.format ?? 'money';
  const currency = input.currency ?? 'COP';
  const maxDrivers = Math.max(1, Math.min(input.maxDrivers ?? DEFAULT_MAX_DRIVERS, 6));
  const dim = input.dimension?.trim() || 'parte';
  const dimPlural =
    input.dimensionPlural?.trim() || (/[aeiouáéó]$/i.test(dim) ? `${dim}s` : `${dim}es`);
  const metric = clip(input.metric || 'La cifra', 60);
  const f = (n: number) => fmt(n, format, currency);

  const cur = totalsByKey(input.current);
  const prev = totalsByKey(input.previous);
  const currentTotal = sum(cur);
  const previousTotal = sum(prev);
  const delta = currentTotal - previousTotal;
  const pct = Math.abs(previousTotal) > EPS ? (delta / Math.abs(previousTotal)) * 100 : null;
  const flatBy = Math.abs(previousTotal) * (input.flatThreshold ?? DEFAULT_FLAT);
  const direction: ChangeStory['direction'] =
    Math.abs(delta) <= Math.max(flatBy, EPS) ? 'flat' : delta > 0 ? 'up' : 'down';
  const goodUp = (input.goodWhen ?? 'up') === 'up';
  const tone: ChangeStory['tone'] =
    direction === 'flat' ? 'neutral' : (direction === 'up') === goodUp ? 'good' : 'bad';

  const keys = new Set([...cur.keys(), ...prev.keys()]);
  const all: ChangeDriver[] = [];
  for (const key of keys) {
    const c = cur.get(key) ?? 0;
    const p = prev.get(key) ?? 0;
    const d = c - p;
    if (Math.abs(d) <= EPS) continue;
    const kind: DriverKind =
      !prev.has(key) || Math.abs(p) <= EPS
        ? 'nuevo'
        : !cur.has(key) || Math.abs(c) <= EPS
          ? 'perdido'
          : d > 0
            ? 'subio'
            : 'bajo';
    all.push({
      key,
      previous: p,
      current: c,
      delta: d,
      share: Math.abs(delta) > EPS ? d / delta : null,
      kind,
      pushes: direction === 'flat' ? d > 0 : Math.sign(d) === Math.sign(delta),
    });
  }
  // Lo que más movió primero; a igual movimiento, orden alfabético (misma entrada, misma frase).
  all.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.key.localeCompare(b.key, 'es'));

  const pushing = all.filter((d) => d.pushes).slice(0, maxDrivers);
  const against = all.filter((d) => !d.pushes).slice(0, maxDrivers);
  const named = new Set([...pushing, ...against].map((d) => d.key));
  const restDrivers = all.filter((d) => !named.has(d.key));
  const rest = {
    count: restDrivers.length,
    delta: restDrivers.reduce((s, d) => s + d.delta, 0),
  };
  const top = pushing[0];
  const concentrated =
    direction !== 'flat' && top && top.share !== null && top.share >= CONCENTRATION ? top : null;

  const describe = (d: ChangeDriver): string => {
    const name = clip(d.key, 40);
    const share =
      direction !== 'flat' && d.share !== null && d.pushes && Math.abs(d.share) >= 0.1
        ? ` (${formatNumber(Math.round(d.share * 100), 0)} % del cambio)`
        : '';
    switch (d.kind) {
      case 'nuevo':
        return `${name}, que no estaba antes, con ${f(d.current)}${share}`;
      case 'perdido':
        return `${name}, que esta vez no aparece (tenía ${f(d.previous)})${share}`;
      case 'subio':
        return `${name}, ${f(d.delta)} más${share}`;
      case 'bajo':
        return `${name}, ${f(-d.delta)} menos${share}`;
    }
  };

  const versus = input.versus?.trim() ? ` ${input.versus.trim()}` : '';
  // «Ventas subieron», «Cartera bajó»: concuerda con la última palabra.
  const many = input.metricIsPlural ?? /s$/i.test(metric.split(/\s+/)[0] ?? '');
  let headline: string;
  if (direction === 'flat') {
    headline = `${metric} casi no ${many ? 'cambiaron' : 'cambió'}${versus}: ${f(currentTotal)}.`;
  } else {
    const verb = direction === 'up' ? (many ? 'subieron' : 'subió') : many ? 'bajaron' : 'bajó';
    const pctText = pct !== null ? ` (${formatPercent(Math.abs(pct))})` : '';
    headline = `${metric} ${verb} ${f(Math.abs(delta))}${pctText}${versus}, hasta ${f(currentTotal)}.`;
  }

  const sentences = [headline];
  if (direction === 'flat') {
    if (all.length) {
      const ups = all.filter((d) => d.delta > 0).slice(0, maxDrivers);
      const downs = all.filter((d) => d.delta < 0).slice(0, maxDrivers);
      if (ups.length && downs.length)
        sentences.push(
          `Pero por dentro sí se movió: ${joinAnd(ups.map(describe))} compensaron a ${joinAnd(downs.map(describe))}.`,
        );
    }
  } else if (concentrated) {
    sentences.push(`Casi todo el cambio viene de ${describe(concentrated)}.`);
    if (against.length) sentences.push(`En contra: ${joinAnd(against.map(describe))}.`);
  } else {
    if (pushing.length)
      sentences.push(
        `Lo que más ${direction === 'up' ? 'empujó' : 'pesó'}: ${joinAnd(pushing.map(describe))}.`,
      );
    if (against.length) sentences.push(`En contra: ${joinAnd(against.map(describe))}.`);
  }
  if (rest.count > 0 && direction !== 'flat')
    sentences.push(
      `El resto (${rest.count === 1 ? `1 ${dim} más` : `${rest.count} ${dimPlural} más`}) ${rest.delta >= 0 ? 'suma' : 'resta'} ${f(Math.abs(rest.delta))}.`,
    );

  // Cascada: de lo anterior a lo actual, paso a paso, cuadrando exacto.
  const waterfall: WaterfallStep[] = [];
  let level = previousTotal;
  const signed = (n: number) => `${n >= 0 ? '+' : '−'} ${f(Math.abs(n))}`;
  waterfall.push({
    label: 'Antes',
    kind: 'start',
    value: previousTotal,
    from: 0,
    to: previousTotal,
    display: f(previousTotal),
  });
  const steps = [...pushing, ...against].sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  for (const d of steps) {
    waterfall.push({
      label: d.key,
      kind: 'delta',
      value: d.delta,
      from: level,
      to: level + d.delta,
      display: signed(d.delta),
    });
    level += d.delta;
  }
  if (rest.count > 0 && Math.abs(rest.delta) > EPS) {
    waterfall.push({
      label: 'Otros',
      kind: 'delta',
      value: rest.delta,
      from: level,
      to: level + rest.delta,
      display: signed(rest.delta),
    });
    level += rest.delta;
  }
  waterfall.push({
    label: 'Ahora',
    kind: 'end',
    value: currentTotal,
    from: 0,
    to: currentTotal,
    display: f(currentTotal),
  });

  return {
    metric,
    previousTotal,
    currentTotal,
    delta,
    pct,
    direction,
    tone,
    drivers: all,
    pushing,
    against,
    rest,
    concentrated,
    headline,
    sentences,
    text: sentences.join(' '),
    waterfall,
  };
}
