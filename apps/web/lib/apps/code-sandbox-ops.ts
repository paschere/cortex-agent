/**
 * LA COPIA DE PRUEBA, EN PURO: contesta las operaciones del SDK de una pantalla con código
 * sobre datos inventados que viven en el navegador (ver code-sandbox.ts y, en el servidor,
 * packages/agent-tools/src/apps/code/sandbox.ts, que arma los datos y resuelve el rol).
 *
 * Imita lo que hace `runSdkOp` en el servidor con los permisos YA RESUELTOS que manda el
 * servidor: una tabla que el rol no lee no se lee, sólo se toca lo que se ve, sólo se
 * escriben los campos del rol, «Tomar» respeta a quién está asignada la fila, Aprobar y
 * Rechazar sólo sobre lo pendiente. Lo que NO hace: reglas automáticas, fórmulas que se
 * recalculan, funciones de servidor ni Cortex leyendo documentos (se dice en claro).
 *
 * Los tipos se repiten aquí a propósito; del paquete del servidor sólo se usan las
 * fórmulas (puras, las mismas que calculan al guardar). Este archivo se carga sólo en
 * la prueba (import dinámico en code-sandbox.ts).
 */

import { applyComputed } from '@cortex/agent-tools/src/trackers/computed';
import { type TrackerField, rowLabel } from '@cortex/agent-tools/src/trackers/schema';
import { setAmbientTrm } from '@cortex/agent-tools/src/trackers/trm';

export type SandboxRead =
  | { kind: 'all' }
  | { kind: 'own'; userId: string; external?: boolean }
  | { kind: 'equals'; field: string; value: string | null }
  | { kind: 'none' };

export interface SbField {
  key: string;
  label: string;
  type: string;
  options?: string[];
  computed?: boolean;
  tracker?: string;
  default?: string | number;
  formula?: string;
  percent?: boolean;
  lookup?: { via: string; field: string; editable?: boolean };
  required?: boolean;
  /** Campo con flujo por estados (sólo importa para el nombre de la fila). */
  flow?: boolean;
}

export interface SbAction {
  key: string;
  label: string;
  kind: 'set_field' | 'notify' | 'claim' | 'approve' | 'reject';
  field?: string;
  value?: string | number;
  nameField?: string;
  statusField?: string;
  when?: string;
  dateField?: string;
  timeField?: string;
  assigneesField?: string;
  requireFields?: string[];
  approval?: {
    field: string;
    pending: string;
    approved: string;
    rejected: string;
    notesField?: string;
  };
}

export interface SbRow {
  id: string;
  label: string;
  values: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  created_by: string | null;
}

export interface SbTable {
  name: string;
  fields: SbField[];
  policy: {
    read: SandboxRead;
    create: boolean;
    edit: 'none' | 'own' | 'all';
    editWhere: { field: string; value: string } | null;
    fields: string[] | null;
  };
  actions: SbAction[];
  rows: SbRow[];
}

export interface SbState {
  version: 1;
  key: string;
  source: 'archivo' | 'ejemplo';
  user: { id: string; name: string; role: string; attributes: Record<string, string>; ref: string };
  tables: Record<string, SbTable>;
  people: Array<{ ref: string; name: string; roleKey: string; roleName: string; onShift: boolean }>;
  locations: Array<{
    userId: string;
    name: string;
    lat: number;
    lng: number;
    accuracy?: number;
    at: string;
  }>;
  geofences: Array<{ id: string; name: string; lat: number; lng: number; radiusM: number }>;
  zone: string;
  trm?: Array<{ from: string; to: string; value: number }>;
  /** Contador para los ids de lo que se crea en la prueba. */
  seq?: number;
}

/** Un «no» de la prueba: el mensaje se muestra tal cual, como los del servidor. */
export class SandboxError extends Error {
  override name = 'SandboxError';
}

const no = (message: string): never => {
  throw new SandboxError(message);
};

const SCOPE_BLOCKED = 'Tu rol en esta aplicación no ve esta tabla.';
const GONE = 'Esa fila ya no está en la tabla.';
const FIELD_RE = /^[a-zA-Z0-9_]{1,60}$/;

/** Las operaciones que en la prueba no corren, con lo que se le dice a quien prueba. */
export const SANDBOX_REFUSED: Record<string, string> = {
  'docs.scan': 'En la prueba Cortex no lee documentos: escribe los datos a mano.',
  'voice.transcribe': 'En la prueba Cortex no transcribe la voz: escribe el texto.',
  'ai.ask': 'En la prueba Cortex no responde preguntas: eso funciona con los datos reales.',
  'functions.call': 'En la prueba no corren las funciones del servidor de la app.',
  'db.query': 'En la prueba no se consulta la base propia de la app.',
};

const asObj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Una relación guardada como en el servidor: el texto JSON `{"id","label"}`. */
function relationOf(v: unknown): { id: string; label: string } | null {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    return 'id' in o ? { id: String(o.id ?? ''), label: String(o.label ?? '') } : null;
  }
  if (typeof v !== 'string' || !v.trim().startsWith('{')) return null;
  try {
    const o = JSON.parse(v) as Record<string, unknown>;
    return 'id' in o ? { id: String(o.id ?? ''), label: String(o.label ?? '') } : null;
  } catch {
    return null;
  }
}

const text = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  const rel = relationOf(v);
  if (rel) return rel.label || rel.id;
  if (typeof v === 'object' && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    return String(o.label ?? o.id ?? '');
  }
  return String(v);
};

/** ¿El valor guardado coincide con lo pedido en `where`? (una relación vale por id o por nombre). */
export function matches(stored: unknown, wanted: unknown): boolean {
  const w = wanted === null || wanted === undefined ? '' : String(wanted);
  const raw =
    stored === null || stored === undefined
      ? ''
      : typeof stored === 'object'
        ? JSON.stringify(stored)
        : String(stored);
  if (raw === w) return true;
  const rel = relationOf(stored);
  return Boolean(rel && (rel.id === w || rel.label === w));
}

function visible(read: SandboxRead, row: SbRow): boolean {
  switch (read.kind) {
    case 'all':
      return true;
    case 'none':
      return false;
    case 'own':
      return row.created_by === read.userId;
    case 'equals':
      return read.value !== null && text(row.values[read.field]) === read.value;
  }
}

function canEdit(state: SbState, t: SbTable, row: SbRow): boolean {
  const p = t.policy;
  if (p.edit === 'all') return true;
  if (p.edit === 'none') return false;
  if (row.created_by === state.user.id) return true;
  return Boolean(p.editWhere && text(row.values[p.editWhere.field]) === p.editWhere.value);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Fecha y hora locales de la prueba (la zona de los datos). */
export function localNow(zone: string, now = new Date()): { date: string; hm: string } {
  const m = /^([+-])(\d{2}):(\d{2})$/.exec(zone);
  const mins = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : -300;
  const d = new Date(now.getTime() + mins * 60_000);
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    hm: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`,
  };
}

function rowOut(r: SbRow) {
  return {
    id: r.id,
    label: r.label,
    values: structuredClone(r.values),
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

const fieldsOut = (t: SbTable) =>
  t.fields.map((f) => ({
    key: f.key,
    label: f.label,
    type: f.type,
    ...(f.options?.length ? { options: f.options } : {}),
  }));

function readable(state: SbState, slug: unknown): SbTable {
  if (typeof slug !== 'string' || !slug) return no('Falta la tabla.');
  const t = state.tables[slug];
  if (!t) return no(`La tabla «${slug}» no existe.`);
  if (t.policy.read.kind === 'none') return no(SCOPE_BLOCKED);
  return t;
}

function findVisible(t: SbTable, id: unknown): SbRow {
  const row = t.rows.find((r) => r.id === String(id ?? ''));
  if (!row || !visible(t.policy.read, row)) return no(GONE);
  return row;
}

/** El nombre de la fila, con la misma regla que el servidor (`rowLabel`). */
function labelOf(t: SbTable, values: Record<string, unknown>, fallback: string): string {
  const fields = t.fields.map((f) => ({
    ...f,
    flow: f.flow ? {} : undefined,
  })) as unknown as TrackerField[];
  const label = rowLabel(fields, values as Record<string, string | number>);
  return label === 'Sin nombre' ? fallback : label;
}

/** Una relación escrita como id pasa a `{id, label}`, como la guarda el servidor. */
function normalizeRelations(state: SbState, t: SbTable, values: Record<string, unknown>) {
  for (const f of t.fields) {
    if (f.type !== 'relation' || !f.tracker || !(f.key in values)) continue;
    const v = values[f.key];
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      values[f.key] = JSON.stringify(v);
      continue;
    }
    if (typeof v !== 'string' || !v) continue;
    if (v.trim().startsWith('{')) continue;
    const target = state.tables[f.tracker]?.rows.find((r) => r.id === v);
    if (target) values[f.key] = JSON.stringify({ id: target.id, label: target.label });
  }
}

function checkKeys(t: SbTable, slug: string, keys: string[]) {
  const known = new Set(t.fields.map((f) => f.key));
  const unknown = keys.filter((k) => !known.has(k));
  if (unknown.length) no(`${unknown.map((k) => `«${k}»`).join(', ')} no es campo de «${slug}».`);
  const allowed = t.policy.fields;
  const outside = allowed ? keys.filter((k) => !allowed.includes(k)) : [];
  if (outside.length) no(`Tu rol no puede escribir ${outside.map((k) => `«${k}»`).join(', ')}.`);
}

/**
 * Lo que la app real recalcula al guardar: los campos que traen un dato de la fila
 * relacionada (lookup) y las fórmulas. Las reglas automáticas no: eso no corre en la prueba.
 */
function recompute(state: SbState, t: SbTable, row: SbRow, now: Date) {
  for (const f of t.fields) {
    if (!f.lookup) continue;
    if (f.lookup.editable && text(row.values[f.key]).trim()) continue;
    const via = t.fields.find((x) => x.key === f.lookup?.via);
    const target = via?.tracker ? state.tables[via.tracker] : undefined;
    const raw = row.values[f.lookup.via];
    const id = relationOf(raw)?.id ?? text(raw);
    const hit = target?.rows.find((r) => r.id === id);
    if (hit) row.values[f.key] = structuredClone(hit.values[f.lookup.field]);
    else if (!f.lookup.editable) delete row.values[f.key];
  }
  if (!t.fields.some((f) => f.formula)) return;
  if (state.trm?.length) setAmbientTrm(state.trm);
  const local = localNow(state.zone, now);
  const res = applyComputed(t.fields, row.values as Record<string, string | number>, {
    today: local.date,
    now: local.hm,
  });
  row.values = res.values as Record<string, unknown>;
}

/** Lo que cambió una escritura: la tabla, para avisar a las pantallas que la miran. */
export interface SbResult {
  data: unknown;
  changed?: string;
}

/**
 * Corre una operación del SDK sobre la copia (la cambia en el lugar). `now` y `newId`
 * se inyectan para las pruebas.
 */
export function runSandboxOp(
  state: SbState,
  op: string,
  rawArgs: unknown,
  deps: { now?: () => Date; file?: { url: string; name: string; mime: string; size: number } } = {},
): SbResult {
  const args = asObj(rawArgs);
  const now = deps.now ?? (() => new Date());
  const refused = SANDBOX_REFUSED[op];
  if (refused) return no(refused);
  switch (op) {
    case 'user.me':
      return { data: { ...state.user, attributes: { ...state.user.attributes } } };
    case 'tables.list':
      return {
        data: Object.entries(state.tables)
          .filter(([, t]) => t.policy.read.kind !== 'none')
          .map(([id, t]) => ({ id, name: t.name, fields: fieldsOut(t) })),
      };
    case 'tables.query': {
      const slug = String(args.table ?? '');
      const t = readable(state, slug);
      const known = new Set(t.fields.map((f) => f.key));
      let rows = t.rows.filter((r) => visible(t.policy.read, r));
      for (const [k, v] of Object.entries(asObj(args.where))) {
        if (!FIELD_RE.test(k) || !known.has(k)) no(`«${k}» no es un campo de «${slug}».`);
        rows = rows.filter((r) => matches(r.values[k], v));
      }
      const search = typeof args.search === 'string' ? args.search.trim().toLowerCase() : '';
      if (search) rows = rows.filter((r) => r.label.toLowerCase().includes(search));
      const order = asObj(args.order);
      const field = typeof order.field === 'string' ? order.field : 'updated_at';
      const asc = order.field ? order.dir !== 'desc' : false;
      const meta = ['created_at', 'updated_at', 'label'].includes(field);
      if (!meta && !known.has(field)) no(`«${field}» no es un campo de «${slug}».`);
      const keyOf = (r: SbRow) => (meta ? String(r[field as 'label']) : text(r.values[field]));
      rows = [...rows].sort((a, b) => {
        const x = keyOf(a);
        const y = keyOf(b);
        return (x < y ? -1 : x > y ? 1 : 0) * (asc ? 1 : -1);
      });
      const limit = Math.max(1, Math.min(Number(args.limit) || 100, 500));
      const offset = Math.max(0, Number(args.offset) || 0);
      return {
        data: { rows: rows.slice(offset, offset + limit).map(rowOut), fields: fieldsOut(t) },
      };
    }
    case 'tables.get': {
      const t = readable(state, args.table);
      return { data: rowOut(findVisible(t, args.id)) };
    }
    case 'tables.insert': {
      const slug = String(args.table ?? '');
      const t = state.tables[slug] ?? no(`La tabla «${slug}» no existe.`);
      if (!t.policy.create) no('Tu rol en esta aplicación no registra en esta tabla.');
      const raw = asObj(args.values);
      const sent = Object.keys(raw).filter((k) => raw[k] !== undefined && raw[k] !== '');
      checkKeys(t, slug, sent);
      const values: Record<string, unknown> = {};
      for (const k of sent) values[k] = structuredClone(raw[k]);
      const read = t.policy.read;
      if (read.kind === 'equals') {
        if (read.value === null) no('Tu usuario no tiene el atributo que esta tabla necesita.');
        values[read.field] = read.value;
      }
      const local = localNow(state.zone, now());
      for (const f of t.fields) {
        if (f.key in values || f.default === undefined) continue;
        values[f.key] =
          f.default === 'today'
            ? local.date
            : f.default === 'now'
              ? now().toISOString()
              : f.default === 'viewer'
                ? state.user.name
                : f.default;
      }
      normalizeRelations(state, t, values);
      state.seq = (state.seq ?? 0) + 1;
      const at = now().toISOString();
      const row: SbRow = {
        id: `prueba-${state.seq}`,
        label: '',
        values,
        created_at: at,
        updated_at: at,
        created_by: state.user.id,
      };
      recompute(state, t, row, now());
      row.label = labelOf(t, row.values, `Nuevo ${state.seq}`);
      t.rows.push(row);
      return { data: rowOut(row), changed: slug };
    }
    case 'tables.update': {
      const slug = String(args.table ?? '');
      const t = state.tables[slug] ?? no(`La tabla «${slug}» no existe.`);
      if (t.policy.edit === 'none') no('Tu rol en esta aplicación no edita esta tabla.');
      const row = findVisible(t, args.id);
      if (!canEdit(state, t, row)) no('Sólo puedes editar lo que registraste tú o te tocó a ti.');
      const patch = asObj(args.values);
      const keys = Object.keys(patch).filter((k) => patch[k] !== undefined);
      if (!keys.length) no('No hay nada que cambiar.');
      checkKeys(t, slug, keys);
      const computed = t.fields.filter((f) => f.computed && keys.includes(f.key));
      if (computed.length)
        no(`${computed.map((f) => `«${f.label}»`).join(', ')} se llena sola: no se cambia a mano.`);
      const read = t.policy.read;
      if (
        read.kind === 'equals' &&
        keys.includes(read.field) &&
        text(patch[read.field]) !== read.value
      )
        no('No puedes cambiar ese campo: sacaría la fila de tu alcance.');
      for (const k of keys) row.values[k] = structuredClone(patch[k]);
      normalizeRelations(state, t, row.values);
      recompute(state, t, row, now());
      row.label = labelOf(t, row.values, row.label);
      row.updated_at = now().toISOString();
      return { data: rowOut(row), changed: slug };
    }
    case 'tables.delete': {
      const slug = String(args.table ?? '');
      const t = state.tables[slug] ?? no(`La tabla «${slug}» no existe.`);
      if (t.policy.edit === 'none') no('Tu rol en esta aplicación no edita esta tabla.');
      const row = findVisible(t, args.id);
      if (!canEdit(state, t, row)) no('Sólo puedes borrar lo que registraste tú o te tocó a ti.');
      if (t.policy.fields)
        no('Tu rol no puede tocar todos los campos de esta tabla, así que no borra filas.');
      t.rows = t.rows.filter((r) => r !== row);
      return { data: { id: row.id }, changed: slug };
    }
    case 'tables.listActions': {
      const t = readable(state, args.table);
      return { data: t.actions.map((a) => ({ key: a.key, label: a.label })) };
    }
    case 'tables.action':
      return runAction(state, args, now);
    case 'files.upload': {
      const slug = String(args.table ?? '');
      const t = state.tables[slug] ?? no(`La tabla «${slug}» no existe.`);
      const fieldKey = String(args.field ?? '');
      const def =
        t.fields.find((f) => f.key === fieldKey) ??
        no(`«${fieldKey}» no es un campo de «${slug}».`);
      if (def.type !== 'file') no(`«${def.label}» no recibe archivos.`);
      const file = deps.file ?? no('No llegó ningún archivo.');
      const row = findVisible(t, args.id);
      const current = row.values[fieldKey];
      const list = Array.isArray(current) ? current : current ? [current] : [];
      const next = [...list, file];
      const res = runSandboxOp(
        state,
        'tables.update',
        { table: slug, id: row.id, values: { [fieldKey]: next } },
        { now },
      );
      return {
        data: { url: file.url, name: file.name, values: asObj(res.data).values },
        changed: slug,
      };
    }
    case 'locations.live':
      return { data: state.locations };
    case 'geofences.list':
      return { data: state.geofences };
    case 'location.status':
      return { data: { enabled: false, canShare: false, consented: true } };
    case 'location.evaluate': {
      const lat = Number(args.lat);
      const lng = Number(args.lng);
      let best: { name: string; d: number } | null = null;
      for (const g of state.geofences) {
        const d = distanceM({ lat, lng }, g);
        if (d <= g.radiusM && (!best || d < best.d)) best = { name: g.name, d };
      }
      return {
        data: state.geofences.length
          ? { zone: best?.name ?? null, inside: best !== null }
          : { zone: null, inside: null },
      };
    }
    case 'people.list': {
      const roles = Array.isArray(args.roles) ? args.roles.map(String) : null;
      return { data: state.people.filter((p) => !roles || roles.includes(p.roleKey)) };
    }
    default:
      return no(`La operación «${op}» no existe en el SDK.`);
  }
}

function runAction(state: SbState, args: Record<string, unknown>, now: () => Date): SbResult {
  const slug = String(args.table ?? '');
  const t = state.tables[slug] ?? no(`La tabla «${slug}» no existe.`);
  const wanted = String(args.action ?? '');
  const key = wanted === '__approve' ? 'aprobar' : wanted === '__reject' ? 'rechazar' : wanted;
  const a =
    t.actions.find((x) => x.key === key) ??
    no(`Tu rol en esta aplicación no tiene la acción «${wanted}».`);
  const row = findVisible(t, args.id);
  const v = row.values;
  let message = `Listo: ${a.label.toLowerCase()} en «${row.label}».`;
  if (a.kind === 'approve' || a.kind === 'reject') {
    const ap = a.approval ?? no('Esta tabla no tiene aprobación en esta app.');
    if (text(v[ap.field]) !== ap.pending) no('Esa fila ya fue revisada.');
    v[ap.field] = a.kind === 'approve' ? ap.approved : ap.rejected;
    const reason = typeof args.reason === 'string' ? args.reason.trim().slice(0, 300) : '';
    if (a.kind === 'reject' && ap.notesField && reason) v[ap.notesField] = reason;
    message = `${a.kind === 'approve' ? 'Aprobado' : 'Rechazado'}: «${row.label}».`;
  } else if (a.kind === 'claim' && a.field && a.nameField) {
    const holder = text(v[a.field]).trim();
    if (holder === state.user.id) {
      return { data: { message: `«${row.label}» ya es tuya.`, row: rowOut(row) } };
    }
    if (holder) no(`Ya la tomó ${text(v[a.nameField]).trim() || 'otra persona'}.`);
    if (a.statusField && a.when !== undefined && text(v[a.statusField]) !== a.when)
      no(`Ya no se puede tomar: está en «${text(v[a.statusField]) || '—'}».`);
    if (a.assigneesField) {
      const asked = text(v[a.assigneesField])
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
      if (!asked.includes(state.user.ref))
        no(
          asked.length
            ? 'Está asignada a otra persona.'
            : 'Todavía no está asignada. Pide que te la asignen.',
        );
    }
    v[a.field] = state.user.id;
    v[a.nameField] = state.user.name;
    if (a.statusField && a.value !== undefined) v[a.statusField] = a.value;
    const local = localNow(state.zone, now());
    if (a.dateField) v[a.dateField] = local.date;
    if (a.timeField) v[a.timeField] = local.hm;
    message = `Listo: «${row.label}» quedó a tu nombre.`;
  } else if (a.kind === 'set_field' && a.field && a.value !== undefined) {
    const missing = (a.requireFields ?? []).filter((k) => text(v[k]).trim() === '');
    if (missing.length) {
      const names = missing.map((k) => t.fields.find((f) => f.key === k)?.label ?? k);
      no(`Antes de «${a.label}» completa: ${names.join(', ')}.`);
    }
    v[a.field] = a.value;
  } else if (a.kind === 'notify') {
    message = `Listo: «${a.label}» (en la prueba no se manda ningún aviso).`;
  }
  recompute(state, t, row, now());
  row.label = labelOf(t, row.values, row.label);
  row.updated_at = now().toISOString();
  return { data: { message, row: rowOut(row) }, changed: slug };
}

function distanceM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
