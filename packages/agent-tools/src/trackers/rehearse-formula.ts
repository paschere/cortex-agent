import { NotFoundError, ValidationError } from '@cortex/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { registerTool } from '../registry';
import { applyComputed } from './computed';
import { mergeFields } from './merge-fields';
import {
  FIELD_KEY_RE,
  type TrackerField,
  trackerFieldsPartialSchema,
  trackerFieldsSchema,
} from './schema';
import { getTrackerBySlug } from './store';
import { ensureTrm } from './trm-store';

/**
 * ENSAYO DE FÓRMULAS CON LAS FILAS REALES: «si cambio esta fórmula, ¿qué cambia?».
 *
 * Antes de guardar una fórmula nueva (o cambiada) en una tabla que ya tiene datos,
 * se recalcula cada fila con la definición de hoy y con la nueva, y se cuenta qué
 * cambia: cuántas filas, ejemplos «de → a», y en dinero o números, cómo queda la
 * suma. No escribe nada.
 */

const MAX_ROWS = 5000;
const MAX_EXAMPLES = 6;

type Values = Record<string, string | number>;

export interface FormulaChange {
  key: string;
  label: string;
  type: string;
  changed: number;
  /** Filas que quedan vacías con la nueva (y antes tenían valor). */
  emptied: number;
  examples: Array<{ label: string; from: string; to: string }>;
  /** Sólo número y dinero. */
  sum?: { from: number; to: number };
}

export interface FormulaRehearsal {
  rows: number;
  changes: FormulaChange[];
  truncated: boolean;
}

const show = (v: unknown) => (v === undefined || v === null || v === '' ? '(vacío)' : String(v));
const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** El ensayo en puro: las mismas filas con la definición de hoy y con la nueva. */
export function rehearseFields(
  before: readonly TrackerField[],
  after: readonly TrackerField[],
  rows: ReadonlyArray<{ label: string; values: Values }>,
  opts: { today: string; now: string },
): FormulaRehearsal {
  const oldByKey = new Map(before.map((f) => [f.key, f]));
  // Sólo lo que se llena solo y cambió (o es nuevo).
  const watched = after.filter((f) => {
    if (!f.formula) return false;
    const o = oldByKey.get(f.key);
    return !o || o.formula !== f.formula || o.type !== f.type;
  });
  const changes: FormulaChange[] = watched.map((f) => ({
    key: f.key,
    label: f.label,
    type: f.type,
    changed: 0,
    emptied: 0,
    examples: [],
    ...(f.type === 'number' || f.type === 'money' ? { sum: { from: 0, to: 0 } } : {}),
  }));
  for (const row of rows) {
    const was = applyComputed(before, row.values, opts).values;
    const will = applyComputed(after, row.values, opts).values;
    for (const c of changes) {
      const a = was[c.key];
      const b = will[c.key];
      if (c.sum) {
        c.sum.from += num(a);
        c.sum.to += num(b);
      }
      if (show(a) === show(b)) continue;
      c.changed++;
      if (show(b) === '(vacío)') c.emptied++;
      if (c.examples.length < MAX_EXAMPLES)
        c.examples.push({ label: row.label, from: show(a), to: show(b) });
    }
  }
  return { rows: rows.length, changes, truncated: false };
}

const money = (n: number) =>
  `$${Math.round(n).toLocaleString('es-CO', { maximumFractionDigits: 0 })}`;

export function describeFormulaRehearsal(r: FormulaRehearsal, table: string): string {
  if (!r.changes.length)
    return `Ninguna fórmula nueva o cambiada en «${table}»: no hay nada que ensayar.`;
  const lines = [`Ensayo con las ${r.rows} filas de «${table}» (no se guardó nada):`];
  for (const c of r.changes) {
    lines.push(
      c.changed
        ? `- «${c.label}»: cambia en ${c.changed} de ${r.rows} filas${c.emptied ? ` (${c.emptied} quedarían vacías)` : ''}.`
        : `- «${c.label}»: con los datos de hoy no cambia ninguna fila.`,
    );
    if (c.sum && c.changed) {
      const f =
        c.type === 'money'
          ? money
          : (n: number) => n.toLocaleString('es-CO', { maximumFractionDigits: 2 });
      lines.push(`    - La suma pasa de ${f(c.sum.from)} a ${f(c.sum.to)}.`);
    }
    const pretty = (v: string) => {
      const n = Number(v);
      if (v === '(vacío)' || !Number.isFinite(n)) return v;
      return c.type === 'money'
        ? `$${n.toLocaleString('es-CO', { maximumFractionDigits: 2 })}`
        : n.toLocaleString('es-CO', { maximumFractionDigits: 4 });
    };
    for (const e of c.examples) lines.push(`    - ${e.label}: ${pretty(e.from)} → ${pretty(e.to)}`);
  }
  if (r.truncated)
    lines.push(`- Ojo: la tabla es grande; se ensayó con las ${r.rows} filas más recientes.`);
  return lines.join('\n');
}

const bogota = () => {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return { today: `${g('year')}-${g('month')}-${g('day')}`, now: `${g('hour')}:${g('minute')}` };
};

export async function rehearseTrackerFields(
  db: SupabaseClient,
  slug: string,
  fields: unknown,
  removeFields: string[] = [],
): Promise<FormulaRehearsal & { table: string }> {
  const tracker = await getTrackerBySlug(db, slug);
  if (!tracker) throw new NotFoundError(`La tabla «${slug}» no existe.`);
  const incoming = trackerFieldsPartialSchema.parse(fields);
  let merged: TrackerField[];
  try {
    merged = trackerFieldsSchema.parse(mergeFields(tracker.fields, incoming, removeFields).fields);
  } catch (e) {
    throw new ValidationError(e instanceof Error ? e.message : 'Campos inválidos.');
  }
  await ensureTrm(db);
  const { data, error } = await db
    .from('tracker_rows')
    .select('label, values')
    .eq('tracker_id', tracker.id)
    .order('updated_at', { ascending: false })
    .limit(MAX_ROWS);
  if (error) throw error;
  const rows = (data ?? []) as Array<{ label: string; values: Values }>;
  const r = rehearseFields(tracker.fields, merged, rows, bogota());
  return { ...r, truncated: rows.length >= MAX_ROWS, table: tracker.name };
}

export const trackersRehearseFormula = registerTool({
  id: 'trackers.rehearse_formula',
  description:
    "Rehearse a NEW or CHANGED formula field on a table that already has rows, WITHOUT saving: recalculates every row with today's definition and with the proposed one and says how many rows change, examples «from → to», and for number/money how the column total moves. Pass the same `fields` (and `removeFields`) you would pass to trackers.define. Call it BEFORE trackers.define whenever a formula changes on a table people already use, and tell the person the result in plain words. Read-only.",
  inputSchema: z.object({
    slug: z.string().trim().min(1).max(80),
    fields: z.array(z.record(z.string(), z.unknown())).min(1).max(40),
    removeFields: z.array(z.string().regex(FIELD_KEY_RE)).max(20).optional(),
  }),
  outputSchema: z.object({ rows: z.number(), changed: z.number(), markdown: z.string() }),
  rateLimit: { perMinute: 10 },
  handler: async (input, ctx) => {
    const r = await rehearseTrackerFields(
      ctx.db,
      input.slug,
      input.fields,
      input.removeFields ?? [],
    );
    return {
      rows: r.rows,
      changed: r.changes.reduce((a, c) => a + c.changed, 0),
      markdown: describeFormulaRehearsal(r, r.table),
    };
  },
});
