import { ForbiddenError } from '@cortex/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { TrackerField } from '../../trackers/schema';
import { listTrackers } from '../../trackers/store';
import { ambientTrm } from '../../trackers/trm';
import { ensureTrm } from '../../trackers/trm-store';
import { APPROVE_ACTION_ID, REJECT_ACTION_ID, approvalFor } from '../../views/spec';
import type { CustomViewRow } from '../../views/store';
import { personRef } from '../location-shape';
import {
  type AppUser,
  type RowAccess,
  canCreateIn,
  canRunAction,
  editAccessFor,
  rowAccessFor,
  writableFieldsFor,
} from '../permissions';
import { sampleRows } from '../sample-data';
import type { AppAccess } from '../store';
import { actionCandidates, blockViews } from './sdk';
import { getAppCode } from './store';

/**
 * LA COPIA DE PRUEBA DE UNA APP CON CÓDIGO («Ver como…» → «Datos de prueba»).
 *
 * Quien administra la empresa abre la app como Operario, Cliente o Supervisor y la usa
 * DE VERDAD —tomar un vuelo, aprobar una guía, registrar una novedad— sobre datos
 * inventados, sin tocar nada real. Aquí se arma lo que el navegador necesita para eso:
 *
 *   - los datos: el archivo `prueba.json` del código de la app (escrito por quien la hizo,
 *     con su historia) o, si no hay, filas de ejemplo generadas por tabla;
 *   - quién es «yo» en la prueba: la persona que ese archivo pone para el rol (el operario
 *     al que están asignados los vuelos, el cliente con sus prealertas);
 *   - los permisos del rol YA RESUELTOS por tabla (qué filas ve, qué crea, qué edita, qué
 *     campos escribe, qué botones corre), con las mismas funciones de permissions.ts.
 *
 * El navegador guarda la copia y contesta el SDK con ella (lib/apps/code-sandbox.ts en la
 * web). Nada de esto llega a la base: es sólo lectura de la configuración. Las reglas
 * automáticas, las funciones de servidor y Cortex leyendo documentos no corren en la prueba.
 *
 * FECHAS. Los datos se escriben alrededor de un instante (`ahora`). Al abrir la prueba todo
 * se corre la misma cantidad de tiempo hasta hoy: el vuelo que «aterrizó hace 40 minutos»
 * sigue aterrizando hace 40 minutos el día que se abra. Se corren las fechas (AAAA-MM-DD),
 * las horas (HH:MM) y los instantes ISO; los números y el texto no se tocan.
 */

export const SANDBOX_FILE = 'prueba.json';
/** Filas de ejemplo por tabla cuando la app no trae `prueba.json`. */
const SAMPLE_COUNT = 10;
/** Lo que cabe en el navegador sin problema (sessionStorage ronda los 5 MB). */
const MAX_SEED_CHARS = 3_000_000;
/** Días de TRM que viajan con la copia (los datos de prueba no van más atrás). */
const TRM_DAYS = 120;

export interface SandboxPersona {
  id: string;
  name: string;
  attributes?: Record<string, string>;
}

/** El archivo `prueba.json` tal como lo escribe quien hace la app. */
export interface SandboxSeedFile {
  /** El instante alrededor del cual están escritos los datos (ISO con zona). */
  ahora?: string;
  /** Desfase de la hora local de los datos, «-05:00» por omisión (Bogotá). */
  zona?: string;
  /** Quién es «yo» en la prueba, por rol. */
  personas?: Record<string, SandboxPersona>;
  /** Las personas a las que se les puede asignar algo (`people.list`). */
  equipo?: Array<{
    ref: string;
    name: string;
    roleKey: string;
    roleName?: string;
    onShift?: boolean;
  }>;
  /** Dónde está el equipo ahora (`locations.live`). */
  ubicaciones?: Array<{
    userId: string;
    name: string;
    lat: number;
    lng: number;
    accuracy?: number;
    at: string;
  }>;
  tablas?: Record<
    string,
    Array<{
      id: string;
      label?: string;
      values: Record<string, unknown>;
      created_at?: string;
      updated_at?: string;
      created_by?: string | null;
    }>
  >;
}

export interface SandboxField {
  key: string;
  label: string;
  type: string;
  options?: string[];
  /** Se llena sola (fórmula o búsqueda): no se escribe a mano. */
  computed?: boolean;
  /** Relación: la tabla a la que apunta. */
  tracker?: string;
  /** Valor por omisión al crear (`today`, `now`, `viewer` o un valor fijo). */
  default?: string | number;
  /** Para recalcular en el navegador lo que la app real recalcula al guardar. */
  formula?: string;
  percent?: boolean;
  lookup?: { via: string; field: string; editable?: boolean };
  required?: boolean;
  flow?: boolean;
}

/** Un botón de fila que el rol puede correr, con lo que hace (ver rowActionSchema). */
export interface SandboxAction {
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
  /** Aprobar / Rechazar: el campo y sus valores. */
  approval?: {
    field: string;
    pending: string;
    approved: string;
    rejected: string;
    notesField?: string;
  };
}

export interface SandboxPolicy {
  read: RowAccess;
  create: boolean;
  edit: 'none' | 'own' | 'all';
  /** Con `edit: 'own'`: además, las filas donde `field` vale `value`. */
  editWhere: { field: string; value: string } | null;
  /** Campos que escribe; null = todos. */
  fields: string[] | null;
}

export interface SandboxRow {
  id: string;
  label: string;
  values: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  created_by: string | null;
}

export interface SandboxTable {
  name: string;
  fields: SandboxField[];
  policy: SandboxPolicy;
  actions: SandboxAction[];
  rows: SandboxRow[];
}

/** Lo que recibe el navegador para armar la copia de prueba. */
export interface SandboxPayload {
  version: 1;
  /** Cambia si cambian los datos o el rol: una copia guardada con otra llave se descarta. */
  key: string;
  /** De dónde salieron los datos: el archivo de la app o filas de ejemplo. */
  source: 'archivo' | 'ejemplo';
  user: { id: string; name: string; role: string; attributes: Record<string, string>; ref: string };
  tables: Record<string, SandboxTable>;
  people: Array<{ ref: string; name: string; roleKey: string; roleName: string; onShift: boolean }>;
  locations: NonNullable<SandboxSeedFile['ubicaciones']>;
  geofences: Array<{
    id: string;
    name: string;
    lat: number;
    lng: number;
    radiusM: number;
    polygon?: unknown;
  }>;
  zone: string;
  /** TRM oficial reciente: las fórmulas con `trm()` se recalculan igual que en la app real. */
  trm: Array<{ from: string; to: string; value: number }>;
}

// ---------------------------------------------------------------------------
// Fechas: correr todo hasta hoy (puro)
// ---------------------------------------------------------------------------

const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const HM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ZONE_RE = /^([+-])(\d{2}):(\d{2})$/;

/** «-05:00» → -300 (minutos respecto de UTC). */
export function zoneMinutes(zone: string | undefined): number {
  const m = ZONE_RE.exec(zone ?? '');
  if (!m) return -300;
  const mins = Number(m[2]) * 60 + Number(m[3]);
  return m[1] === '-' ? -mins : mins;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Las partes locales (en la zona) de un instante. */
function localParts(ms: number, zoneMin: number) {
  const d = new Date(ms + zoneMin * 60_000);
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    hm: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`,
    s: pad(d.getUTCSeconds()),
  };
}

function zoneLabel(zoneMin: number): string {
  const abs = Math.abs(zoneMin);
  return `${zoneMin < 0 ? '-' : '+'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/**
 * Corre un valor `deltaMs` hacia adelante. `base` es el instante de los datos: una fecha
 * sola se lee a la hora del día de `base` y una hora sola en el día de `base`, así un par
 * fecha + hora se mueve junto mientras no cruce la medianoche.
 */
export function shiftValue(
  value: unknown,
  deltaMs: number,
  baseMs: number,
  zoneMin: number,
): unknown {
  if (deltaMs === 0) return value;
  if (typeof value === 'string') {
    const iso = ISO_RE.exec(value);
    if (iso) {
      const ms = Date.parse(value);
      if (Number.isNaN(ms)) return value;
      const next = ms + deltaMs;
      if (iso[8] === 'Z') return new Date(next).toISOString();
      const z = zoneMinutes(iso[8]);
      const p = localParts(next, z);
      return `${p.date}T${p.hm}${iso[6] !== undefined ? `:${p.s}` : ''}${zoneLabel(z)}`;
    }
    const base = localParts(baseMs, zoneMin);
    if (DATE_RE.test(value)) {
      const ms = Date.parse(`${value}T${base.hm}:00${zoneLabel(zoneMin)}`);
      return Number.isNaN(ms) ? value : localParts(ms + deltaMs, zoneMin).date;
    }
    if (HM_RE.test(value)) {
      const ms = Date.parse(`${base.date}T${value}:00${zoneLabel(zoneMin)}`);
      return Number.isNaN(ms) ? value : localParts(ms + deltaMs, zoneMin).hm;
    }
    return value;
  }
  if (Array.isArray(value)) return value.map((v) => shiftValue(v, deltaMs, baseMs, zoneMin));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = shiftValue(v, deltaMs, baseMs, zoneMin);
    return out;
  }
  return value;
}

// ---------------------------------------------------------------------------
// Permisos ya resueltos por tabla (puro)
// ---------------------------------------------------------------------------

/** Lo que el rol puede hacer en una tabla, ya con los atributos de «yo» puestos. */
export function sandboxPolicyFor(
  access: Pick<AppAccess, 'role'>,
  user: AppUser,
  slug: string,
): SandboxPolicy {
  const perm = access.role.permissions.tables[slug];
  let editWhere: SandboxPolicy['editWhere'] = null;
  if (perm?.editWhere) {
    const attr = /^\$user\.([a-z][a-z0-9_]{0,39})$/.exec(perm.editWhere.equals)?.[1] ?? '';
    const value = attr === 'id' ? user.id : user.attributes[attr];
    if (typeof value === 'string' && value.trim())
      editWhere = { field: perm.editWhere.field, value: value.trim() };
  }
  const writable = writableFieldsFor(access.role, slug);
  return {
    read: rowAccessFor(access.role, user, slug),
    create: canCreateIn(access.role, slug),
    edit: editAccessFor(access.role, slug),
    editWhere,
    fields: writable ? [...writable] : null,
  };
}

function fieldOut(f: TrackerField): SandboxField {
  const out: SandboxField = { key: f.key, label: f.label, type: f.type };
  if (f.options?.length) out.options = f.options;
  if (f.formula || (f.lookup && !f.lookup.editable)) out.computed = true;
  if (f.type === 'relation' && typeof f.tracker === 'string') out.tracker = f.tracker;
  if (f.default !== undefined && f.default !== '') out.default = f.default;
  if (f.formula) out.formula = f.formula;
  if (f.percent) out.percent = true;
  if (f.required) out.required = true;
  if (f.flow) out.flow = true;
  if (f.lookup)
    out.lookup = {
      via: f.lookup.via,
      field: f.lookup.field,
      ...(f.lookup.editable ? { editable: true } : {}),
    };
  return out;
}

/** Un texto corto y estable para la llave de la copia (no es criptográfico). */
function hashOf(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/** Lee `prueba.json` del código de la app; null si no hay o no se entiende. */
export function parseSeedFile(raw: string | undefined | null): SandboxSeedFile | null {
  if (!raw || raw.length > MAX_SEED_CHARS) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as SandboxSeedFile;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Armar la copia para quien mira
// ---------------------------------------------------------------------------

/** Todo lo que hace falta para armar la copia, ya leído de la base (así se prueba sin base). */
export interface SandboxInput {
  appId: string;
  geofences: AppAccess['app']['location']['geofences'];
  role: AppAccess['role'];
  /** Los atributos elegidos en «Ver como…» (mandan sobre los del archivo). */
  attributes: Record<string, string>;
  files: Record<string, string> | null | undefined;
  codeUpdatedAt?: string | null;
  trackers: ReadonlyArray<{ slug: string; name: string; fields: TrackerField[] }>;
  views: CustomViewRow[];
  trm: ReadonlyArray<{ from: string; to: string; value: number }>;
  now: Date;
}

/**
 * La copia de prueba para «Ver como…» de un administrador. `access` es el del rol que
 * se simula (con los atributos que eligió en la dirección).
 */
export async function buildSandbox(
  db: SupabaseClient,
  access: AppAccess,
  opts: { now?: Date } = {},
): Promise<SandboxPayload> {
  if (access.role.admin)
    throw new ForbiddenError('La copia de prueba es para mirar la app con un rol concreto.');
  const [code, trackers, views] = await Promise.all([
    getAppCode(db, access.app.id),
    listTrackers(db, 200),
    blockViews(db, access),
    ensureTrm(db),
  ]);
  return assembleSandbox({
    appId: access.app.id,
    geofences: access.app.location.geofences,
    role: access.role,
    attributes: access.user.attributes,
    files: code?.files,
    codeUpdatedAt: code?.updated_at ?? null,
    trackers,
    views,
    trm: ambientTrm(),
    now: opts.now ?? new Date(),
  });
}

/** La copia, en puro: datos (archivo o ejemplo), «yo», permisos y botones del rol. */
export function assembleSandbox(input: SandboxInput): SandboxPayload {
  const { now, views } = input;
  const access = { role: input.role };
  const seed = parseSeedFile(input.files?.[SANDBOX_FILE]);
  const zone = seed?.zona && ZONE_RE.test(seed.zona) ? seed.zona : '-05:00';
  const zoneMin = zoneMinutes(zone);
  const baseMs = seed?.ahora ? Date.parse(seed.ahora) : Number.NaN;
  const delta = Number.isNaN(baseMs) ? 0 : now.getTime() - baseMs;
  const shift = <T>(v: T): T =>
    Number.isNaN(baseMs) ? v : (shiftValue(v, delta, baseMs, zoneMin) as T);

  // «Yo» en la prueba: la persona que el archivo pone para el rol; los atributos que se
  // eligieron en «Ver como…» mandan sobre los del archivo.
  const persona = seed?.personas?.[access.role.key];
  const user: AppUser = {
    id: persona?.id || 'prueba',
    name: persona?.name || 'Persona de prueba',
    attributes: { ...(persona?.attributes ?? {}), ...input.attributes },
  };

  // Las tablas: las que nombra el rol (las demás no las lee: el SDK las negaría igual).
  const slugs = new Set(Object.keys(access.role.permissions.tables));
  const bySlug = new Map(input.trackers.map((t) => [t.slug, t]));
  const today = localParts(now.getTime(), zoneMin).date;
  const generated = new Map<string, ReturnType<typeof sampleRows>>();
  const tables: Record<string, SandboxTable> = {};
  for (const slug of slugs) {
    const t = bySlug.get(slug);
    if (!t) continue;
    let rows: SandboxRow[];
    if (seed?.tablas) {
      rows = (seed.tablas[slug] ?? []).map((r) => {
        const created = shift(r.created_at ?? seed.ahora ?? now.toISOString());
        return {
          id: String(r.id),
          label: String(r.label ?? r.id),
          values: shift(r.values ?? {}),
          created_at: created,
          updated_at: shift(r.updated_at ?? created),
          created_by: r.created_by ?? null,
        };
      });
    } else {
      const sample = sampleRows(t, { today, relations: generated, count: SAMPLE_COUNT });
      generated.set(slug, sample);
      rows = sample.map((r) => ({ ...r, values: r.values as Record<string, unknown> }));
    }
    const approval = approvalFor({ blocks: views.flatMap((v) => v.spec.blocks) }, slug)?.approval;
    const actions: SandboxAction[] = [];
    for (const c of actionCandidates(views, slug)) {
      if (!canRunAction(access.role, slug, c.actionId)) continue;
      if (c.actionId === APPROVE_ACTION_ID || c.actionId === REJECT_ACTION_ID) {
        if (!approval) continue;
        actions.push({
          key: c.key,
          label: c.label,
          kind: c.actionId === APPROVE_ACTION_ID ? 'approve' : 'reject',
          approval: { ...approval },
        });
        continue;
      }
      const block = c.view.spec.blocks.find((b) => b.id === c.blockId);
      const a =
        block && 'actions' in block ? block.actions.find((x) => x.id === c.actionId) : undefined;
      if (!a || a.kind === 'assign') continue;
      actions.push({
        key: c.key,
        label: c.label,
        kind: a.kind,
        ...(a.field ? { field: a.field } : {}),
        ...(a.value !== undefined ? { value: a.value } : {}),
        ...(a.nameField ? { nameField: a.nameField } : {}),
        ...(a.statusField ? { statusField: a.statusField } : {}),
        ...(a.when !== undefined ? { when: a.when } : {}),
        ...(a.dateField ? { dateField: a.dateField } : {}),
        ...(a.timeField ? { timeField: a.timeField } : {}),
        ...(a.assigneesField ? { assigneesField: a.assigneesField } : {}),
        ...(a.requireFields?.length ? { requireFields: [...a.requireFields] } : {}),
      });
    }
    tables[slug] = {
      name: t.name,
      fields: t.fields.map(fieldOut),
      policy: sandboxPolicyFor(access, user, slug),
      actions,
      rows,
    };
  }

  const people = (seed?.equipo ?? []).map((p) => ({
    ref: p.ref,
    name: p.name,
    roleKey: p.roleKey,
    roleName: p.roleName ?? p.roleKey,
    onShift: p.onShift ?? true,
  }));
  const ref = personRef('member', user.id);
  const key = hashOf(
    JSON.stringify([
      input.appId,
      access.role.key,
      user.attributes,
      input.codeUpdatedAt ?? '',
      seed ? 1 : 0,
    ]),
  );
  return {
    version: 1,
    key,
    source: seed?.tablas ? 'archivo' : 'ejemplo',
    user: { id: user.id, name: user.name, role: access.role.key, attributes: user.attributes, ref },
    tables,
    people,
    locations: shift(seed?.ubicaciones ?? []),
    geofences: input.geofences.map((g) => ({
      id: g.id,
      name: g.name,
      lat: g.lat,
      lng: g.lng,
      radiusM: g.radiusM,
      ...(g.polygon ? { polygon: g.polygon } : {}),
    })),
    zone,
    trm: input.trm
      .filter((r) => r.to >= localParts(now.getTime() - TRM_DAYS * 86_400_000, zoneMin).date)
      .map((r) => ({ from: r.from, to: r.to, value: r.value })),
  };
}
