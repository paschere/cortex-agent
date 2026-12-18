import { NotFoundError } from '@cortex/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getTrackerBySlug } from '../../trackers/store';
import type { CatalogTracker } from '../../views/spec';
import type { CustomAppRow } from '../store';
import { type TemplateContext, simulateRule } from './engine';
import { type AutomationEvent, type Values, matchesTrigger } from './match';
import { type AutomationInput, triggerTracker } from './spec';

/**
 * ENSAYO CON LA OPERACIÓN REAL: «¿qué habría pasado la semana pasada con esta regla?».
 *
 * «Probar con una fila» (simulate.ts) dice qué hace una regla con UNA fila. Aquí se
 * pasa por la regla TODO lo que de verdad ocurrió en los últimos días: cada fila
 * creada y cada cambio guardado en el historial (`custom_view_events`: ediciones,
 * botones, reglas y escrituras de las apps con código, con su «de → a»). La fila de
 * cada momento se reconstruye hacia atrás desde la de hoy, deshaciendo los cambios
 * posteriores. Con una regla de comparación (la versión actual), se dice qué cambia:
 * cuántas veces más o menos correría y con qué filas.
 *
 * No escribe, no avisa, no llama a nadie: usa el mismo motor puro de la corrida
 * (disparador, condiciones, «si / si no»), sin planear filas relacionadas.
 *
 * Lo que no se puede ensayar se dice: horarios, botones de la pantalla y sucesos
 * contables no dejan historial de filas; los cambios hechos fuera de Cortex
 * (importaciones, sincronizaciones) tampoco.
 */

export const REHEARSE_DEFAULT_DAYS = 7;
export const REHEARSE_MAX_DAYS = 60;
const MAX_ROWS = 3000;
const MAX_EVENTS = 6000;
const MAX_EXAMPLES = 8;

/** Un cambio guardado: campo → {from, to}. */
export type RecordedChanges = Record<string, { from?: unknown; to?: unknown }>;

export interface HistoryRow {
  id: string;
  label: string;
  values: Values;
  created_at: string;
}

export interface HistoryEvent {
  rowId: string;
  at: string;
  kind: 'edit' | 'move' | 'action' | 'rule';
  actionId?: string | null;
  changes: RecordedChanges;
  actorKind?: string | null;
}

/** Un suceso del pasado, ya listo para el motor (con la fila de ese momento). */
export interface ReplayedEvent {
  at: string;
  rowId: string;
  label: string;
  kind: 'created' | 'changed';
  before: Values | null;
  after: Values;
  actionId?: string | null;
  /** Lo que cambió en ese momento (vacío al crear). */
  fields: string[];
}

function undo(values: Values, changes: RecordedChanges): Values {
  const out: Values = { ...values };
  for (const [k, c] of Object.entries(changes)) {
    const from = c?.from;
    if (from === undefined || from === null || from === '') delete out[k];
    else out[k] = from as Values[string];
  }
  return out;
}

/**
 * Reconstruye, en orden, lo que pasó en la ventana: cada fila creada y cada cambio,
 * con la fila como estaba antes y después. Puro (se prueba con datos en la mano).
 */
export function replayHistory(
  rows: readonly HistoryRow[],
  events: readonly HistoryEvent[],
  since: Date,
): ReplayedEvent[] {
  const byRow = new Map<string, HistoryEvent[]>();
  for (const e of events) {
    if (!e.changes || typeof e.changes !== 'object') continue;
    const list = byRow.get(e.rowId) ?? [];
    list.push(e);
    byRow.set(e.rowId, list);
  }
  const out: ReplayedEvent[] = [];
  const sinceMs = since.getTime();
  for (const row of rows) {
    // Del más nuevo al más viejo: se deshace cada cambio para llegar al momento anterior.
    const list = (byRow.get(row.id) ?? []).slice().sort((a, b) => b.at.localeCompare(a.at));
    let current: Values = { ...row.values };
    const steps: ReplayedEvent[] = [];
    for (const e of list) {
      const after = current;
      const before = undo(after, e.changes);
      if (Date.parse(e.at) >= sinceMs)
        steps.push({
          at: e.at,
          rowId: row.id,
          label: row.label,
          kind: 'changed',
          before,
          after,
          actionId: e.actionId ?? null,
          fields: Object.keys(e.changes),
        });
      current = before;
    }
    if (Date.parse(row.created_at) >= sinceMs)
      steps.push({
        at: row.created_at,
        rowId: row.id,
        label: row.label,
        kind: 'created',
        before: null,
        after: current,
        fields: [],
      });
    out.push(...steps);
  }
  return out.sort((a, b) => a.at.localeCompare(b.at));
}

type RuleSpec = Pick<AutomationInput, 'trigger' | 'conditions' | 'actions'>;

const APPROVE_ID = '__approve';
const REJECT_ID = '__reject';

/** El suceso del motor que corresponde a un momento del pasado, según lo que escucha la regla. */
function eventFor(
  rule: RuleSpec,
  r: ReplayedEvent,
  slug: string,
  trackerId: string,
): AutomationEvent | null {
  const t = rule.trigger.type;
  const base = {
    trackerId,
    trackerSlug: slug,
    rowId: r.rowId,
    label: r.label,
    version: r.at,
    actor: { kind: 'member' as const },
    chain: [],
    depth: 0,
  };
  if (r.kind === 'created') {
    if (t === 'row_created' || t === 'form_submitted')
      return { ...base, kind: t, before: null, after: r.after };
    return null;
  }
  if (t === 'approval_decided') {
    if (r.actionId !== APPROVE_ID && r.actionId !== REJECT_ID) return null;
    return {
      ...base,
      kind: 'approval_decided',
      before: r.before,
      after: r.after,
      decision: r.actionId === APPROVE_ID ? 'approved' : 'rejected',
    };
  }
  if (t === 'row_updated')
    return { ...base, kind: 'row_updated', before: r.before, after: r.after };
  return null;
}

export interface RehearsalFire {
  at: string;
  rowId: string;
  label: string;
  /** Lo que habría hecho (sólo las acciones que corren con esa fila). */
  actions: string[];
}

export interface RuleRehearsal {
  days: number;
  since: string;
  /** Lo que se revisó: filas creadas y cambios guardados en la ventana. */
  seen: { created: number; changed: number };
  fires: number;
  examples: RehearsalFire[];
  /** Con una regla para comparar (la de hoy). */
  compare?: {
    fires: number;
    /** Corre con el cambio y antes no. */
    onlyNew: RehearsalFire[];
    onlyNewCount: number;
    /** Corría antes y con el cambio ya no. */
    onlyOld: RehearsalFire[];
    onlyOldCount: number;
  };
  /** Lo que el ensayo no pudo ver (para no prometer de más). */
  notes: string[];
}

function runOn(
  rule: RuleSpec,
  replay: readonly ReplayedEvent[],
  tracker: CatalogTracker & { id: string },
  appName: string,
): Map<string, RehearsalFire> {
  const fired = new Map<string, RehearsalFire>();
  const labels = Object.fromEntries(tracker.fields.map((f) => [f.key, f.label]));
  const types = Object.fromEntries(tracker.fields.map((f) => [f.key, f.type]));
  for (const r of replay) {
    const event = eventFor(rule, r, tracker.slug, tracker.id);
    if (!event) continue;
    if (!matchesTrigger(rule.trigger, event, tracker.slug)) continue;
    const ctx: TemplateContext = {
      after: r.after,
      before: r.before,
      label: r.label,
      appName,
      rowId: r.rowId,
      labels,
      types,
    };
    const sim = simulateRule(rule, event, ctx, tracker, new Date(r.at), true);
    if (!sim.conditions.ok) continue;
    fired.set(`${r.rowId}@${r.at}`, {
      at: r.at,
      rowId: r.rowId,
      label: r.label,
      actions: sim.actions.filter((a) => a && !a.skipped).map((a) => a.summary),
    });
  }
  return fired;
}

/** El ensayo, en puro: la regla (y la de comparación) contra lo que pasó. */
export function rehearseRuleOn(
  rule: RuleSpec,
  replay: readonly ReplayedEvent[],
  tracker: CatalogTracker & { id: string },
  opts: { appName: string; days: number; since: Date; compareTo?: RuleSpec | null },
): RuleRehearsal {
  const now = runOn(rule, replay, tracker, opts.appName);
  const notes: string[] = [];
  const t = rule.trigger.type;
  if (!['row_created', 'form_submitted', 'row_updated', 'approval_decided'].includes(t))
    notes.push(
      'Este tipo de disparador (horario, botón o suceso contable) no deja historial de filas: el ensayo no lo puede repetir.',
    );
  if (t === 'form_submitted')
    notes.push(
      'Las filas creadas cuentan como formularios enviados, sin mirar en qué pantalla se llenaron.',
    );
  notes.push(
    'Sólo se ven los cambios hechos dentro de Cortex; lo que llegó por importación o sincronización no queda en el historial.',
  );
  const seen = {
    created: replay.filter((r) => r.kind === 'created').length,
    changed: replay.filter((r) => r.kind === 'changed').length,
  };
  const result: RuleRehearsal = {
    days: opts.days,
    since: opts.since.toISOString(),
    seen,
    fires: now.size,
    examples: [...now.values()].slice(-MAX_EXAMPLES),
    notes,
  };
  if (opts.compareTo) {
    const old = runOn(opts.compareTo, replay, tracker, opts.appName);
    const onlyNew = [...now.entries()].filter(([k]) => !old.has(k)).map(([, v]) => v);
    const onlyOld = [...old.entries()].filter(([k]) => !now.has(k)).map(([, v]) => v);
    result.compare = {
      fires: old.size,
      onlyNew: onlyNew.slice(-MAX_EXAMPLES),
      onlyNewCount: onlyNew.length,
      onlyOld: onlyOld.slice(-MAX_EXAMPLES),
      onlyOldCount: onlyOld.length,
    };
  }
  return result;
}

/** Las filas y el historial de una tabla en la ventana (sólo lectura). */
export async function loadHistory(
  db: SupabaseClient,
  trackerId: string,
  since: Date,
): Promise<{ rows: HistoryRow[]; events: HistoryEvent[]; truncated: boolean }> {
  const iso = since.toISOString();
  const { data: rowsData, error } = await db
    .from('tracker_rows')
    .select('id, label, values, created_at')
    .eq('tracker_id', trackerId)
    .gte('updated_at', iso)
    .order('updated_at', { ascending: false })
    .limit(MAX_ROWS);
  if (error) throw error;
  const rows = (rowsData ?? []) as HistoryRow[];
  const events: HistoryEvent[] = [];
  const ids = rows.map((r) => r.id);
  for (let i = 0; i < ids.length && events.length < MAX_EVENTS; i += 200) {
    const { data, error: e } = await db
      .from('custom_view_events')
      .select('tracker_row_id, created_at, kind, action_id, changes, actor_kind')
      .in('tracker_row_id', ids.slice(i, i + 200))
      .gte('created_at', iso)
      .order('created_at', { ascending: false })
      .limit(MAX_EVENTS);
    if (e) throw e;
    for (const x of (data ?? []) as Array<{
      tracker_row_id: string;
      created_at: string;
      kind: HistoryEvent['kind'];
      action_id: string | null;
      changes: RecordedChanges | null;
      actor_kind: string | null;
    }>)
      events.push({
        rowId: x.tracker_row_id,
        at: x.created_at,
        kind: x.kind,
        actionId: x.action_id,
        changes: x.changes ?? {},
        actorKind: x.actor_kind,
      });
  }
  return { rows, events, truncated: rows.length >= MAX_ROWS || events.length >= MAX_EVENTS };
}

/** El ensayo de una regla con lo que pasó de verdad en los últimos `days` días. */
export async function rehearseAutomation(
  db: SupabaseClient,
  app: Pick<CustomAppRow, 'id' | 'name'>,
  rule: RuleSpec,
  opts: { days?: number; compareTo?: RuleSpec | null; now?: Date } = {},
): Promise<RuleRehearsal & { table: string | null }> {
  const days = Math.min(
    Math.max(Math.round(opts.days ?? REHEARSE_DEFAULT_DAYS), 1),
    REHEARSE_MAX_DAYS,
  );
  const now = opts.now ?? new Date();
  const since = new Date(now.getTime() - days * 86_400_000);
  const slug = triggerTracker(rule.trigger);
  if (!slug || rule.trigger.type === 'accounting_event')
    return {
      ...rehearseRuleOn(
        rule,
        [],
        { id: '', slug: '', name: '', fields: [] },
        {
          appName: app.name,
          days,
          since,
          compareTo: opts.compareTo,
        },
      ),
      table: null,
    };
  const tracker = await getTrackerBySlug(db, slug);
  if (!tracker) throw new NotFoundError(`La tabla «${slug}» no existe.`);
  const { rows, events, truncated } = await loadHistory(db, tracker.id, since);
  const replay = replayHistory(rows, events, since);
  const result = rehearseRuleOn(
    rule,
    replay,
    { id: tracker.id, slug: tracker.slug, name: tracker.name, fields: tracker.fields },
    { appName: app.name, days, since, compareTo: opts.compareTo },
  );
  if (truncated) result.notes.unshift('Hubo demasiado movimiento: se ensayó con lo más reciente.');
  return { ...result, table: tracker.name };
}

const when = (iso: string) =>
  new Date(iso).toLocaleString('es-CO', {
    timeZone: 'America/Bogota',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

/** El ensayo en español, para el chat o el editor. */
export function describeRehearsal(r: RuleRehearsal & { table?: string | null }): string {
  const times = (n: number) => (n === 1 ? '1 vez' : `${n} veces`);
  const lines = [
    `Ensayo con los últimos ${r.days} días${r.table ? ` de «${r.table}»` : ''} (no se hizo nada): ${r.seen.created} filas nuevas y ${r.seen.changed} cambios revisados.`,
  ];
  if (r.compare) {
    lines.push(
      `- Con el cambio, la regla habría corrido ${times(r.fires)}; como está hoy, ${times(r.compare.fires)}.`,
    );
    if (r.compare.onlyNewCount)
      lines.push(
        `- Correría además ${times(r.compare.onlyNewCount)}:`,
        ...r.compare.onlyNew.map((f) => `    - ${f.label} (${when(f.at)})`),
      );
    if (r.compare.onlyOldCount)
      lines.push(
        `- Dejaría de correr ${times(r.compare.onlyOldCount)}:`,
        ...r.compare.onlyOld.map((f) => `    - ${f.label} (${when(f.at)})`),
      );
    if (!r.compare.onlyNewCount && !r.compare.onlyOldCount)
      lines.push('- Con lo que pasó, el cambio no habría cambiado nada.');
  } else {
    lines.push(`- La regla habría corrido ${times(r.fires)}.`);
  }
  const ex = r.compare ? [] : r.examples;
  if (ex.length)
    lines.push(
      '- Por ejemplo:',
      ...ex.map(
        (f) =>
          `    - ${f.label} (${when(f.at)}): ${f.actions.join(' · ') || 'sin acciones con esa fila'}`,
      ),
    );
  for (const n of r.notes) lines.push(`- Ojo: ${n}`);
  return lines.join('\n');
}
