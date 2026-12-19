/**
 * ENSAYO DE PERMISOS: antes de guardar los roles de una aplicación, qué le
 * pasaría a cada persona REAL que tiene ese rol.
 *
 *   - Qué filas deja de ver (o empieza a ver) en cada tabla, contadas con las
 *     filas de verdad y sus atributos de verdad (su «cliente», su id…).
 *   - Qué de lo que HIZO en los últimos días ya no podría hacer: editar esa
 *     fila, ese campo, ese botón, aprobar, crear.
 *   - A quién le falta un atributo que el rol nuevo pide (vería cero filas).
 *   - Quién se queda FUERA de la app porque su rol se borra.
 *
 * La parte de decidir es pura y usa las mismas funciones que el servidor
 * (permissions.ts): lo que el ensayo dice es lo que el servidor haría.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  APPROVAL_ACTION_IDS,
  type AppPermissions,
  type AppUser,
  type ResolvedRole,
  canCreateIn,
  canEditRow,
  canRunAction,
  fieldsOutside,
  parsePermissions,
  requiredAttributes,
  rowAccessFor,
  rowVisible,
} from './permissions';

export interface RehearsalPerson extends AppUser {
  roleKey: string;
}

export interface RehearsalRow {
  id: string;
  tracker: string;
  label: string;
  values: Record<string, string | number>;
  created_by: string | null;
  created_by_app_user: string | null;
  created_at: string;
}

export interface RehearsalEvent {
  rowId: string;
  actor: string;
  actorKind: 'member' | 'app_user';
  kind: string;
  actionId: string | null;
  fields: string[];
}

export interface RoleDraft {
  key: string;
  name: string;
  permissions: AppPermissions;
}

export interface PersonImpact {
  id: string;
  name: string;
  external: boolean;
  roleKey: string;
  roleName: string;
  /** Su rol desaparece: queda fuera de la app hasta que le asignen otro. */
  removed: boolean;
  tables: Array<{ tracker: string; before: number; after: number }>;
  /** Cosas que sí hizo y con el rol nuevo no podría. */
  blocked: number;
  examples: string[];
  missingAttributes: string[];
}

export interface PermissionsRehearsal {
  days: number;
  changedRoles: string[];
  removedRoles: string[];
  people: PersonImpact[];
  totals: { people: number; losing: number; gaining: number; blocked: number; outside: number };
}

const role = (r: RoleDraft): ResolvedRole => ({
  key: r.key,
  name: r.name,
  permissions: parsePermissions(r.permissions),
  admin: false,
});

/** Lo que podía hacer y ya no: null si sigue pudiendo (o si tampoco podía antes). */
function lostAbility(
  before: ResolvedRole,
  after: ResolvedRole,
  user: AppUser,
  row: RehearsalRow,
  e: RehearsalEvent,
): string | null {
  const can = (r: ResolvedRole) => {
    if (!rowVisible(rowAccessFor(r, user, row.tracker), row)) return false;
    if (e.kind === 'action' && e.actionId) return canRunAction(r, row.tracker, e.actionId);
    if (e.kind === 'delete') return false;
    return (
      canEditRow(r, user, row.tracker, row) && fieldsOutside(r, row.tracker, e.fields).length === 0
    );
  };
  if (!can(before) || can(after)) return null;
  const what =
    e.kind === 'action' && e.actionId
      ? APPROVAL_ACTION_IDS.includes(e.actionId)
        ? 'aprobar o rechazar'
        : `usar el botón «${e.actionId}»`
      : e.fields.length
        ? `cambiar ${e.fields.slice(0, 3).join(', ')}`
        : 'editar';
  return `${what} en «${row.label || row.id.slice(0, 8)}» (${row.tracker})`;
}

export function rehearsePermissions(input: {
  saved: RoleDraft[];
  draft: RoleDraft[];
  people: RehearsalPerson[];
  rows: RehearsalRow[];
  events: RehearsalEvent[];
  since: Date;
  days: number;
}): PermissionsRehearsal {
  const savedBy = new Map(input.saved.map((r) => [r.key, r]));
  const draftBy = new Map(input.draft.map((r) => [r.key, r]));
  const same = (a: RoleDraft, b: RoleDraft) =>
    JSON.stringify(parsePermissions(a.permissions)) ===
    JSON.stringify(parsePermissions(b.permissions));
  const changedRoles = input.saved
    .filter((r) => draftBy.has(r.key) && !same(r, draftBy.get(r.key) as RoleDraft))
    .map((r) => r.key);
  const removedRoles = input.saved.filter((r) => !draftBy.has(r.key)).map((r) => r.key);
  const touched = new Set([...changedRoles, ...removedRoles]);

  const byTracker = new Map<string, RehearsalRow[]>();
  const byId = new Map<string, RehearsalRow>();
  for (const r of input.rows) {
    byId.set(r.id, r);
    if (!byTracker.has(r.tracker)) byTracker.set(r.tracker, []);
    byTracker.get(r.tracker)?.push(r);
  }
  const sinceIso = input.since.toISOString();

  const people: PersonImpact[] = [];
  for (const p of input.people) {
    if (!touched.has(p.roleKey)) continue;
    const savedRole = savedBy.get(p.roleKey);
    if (!savedRole) continue;
    const before = role(savedRole);
    const removed = !draftBy.has(p.roleKey);
    const nextRole = draftBy.get(p.roleKey);
    // Sin rol, la persona no entra: todo es «ya no puede».
    const after: ResolvedRole = nextRole
      ? role(nextRole)
      : { key: p.roleKey, name: '', permissions: { tables: {}, export: false }, admin: false };

    const trackers = new Set([
      ...Object.keys(before.permissions.tables),
      ...Object.keys(after.permissions.tables),
    ]);
    const tables = [...trackers]
      .map((tracker) => {
        const rows = byTracker.get(tracker) ?? [];
        const a = rowAccessFor(before, p, tracker);
        const b = rowAccessFor(after, p, tracker);
        return {
          tracker,
          before: rows.filter((r) => rowVisible(a, r)).length,
          after: rows.filter((r) => rowVisible(b, r)).length,
        };
      })
      .filter((t) => t.before !== t.after);

    const examples: string[] = [];
    const seen = new Set<string>();
    let blocked = 0;
    const note = (text: string) => {
      blocked++;
      if (examples.length < 5 && !seen.has(text)) {
        seen.add(text);
        examples.push(text);
      }
    };
    const actorKind = p.external ? 'app_user' : 'member';
    for (const e of input.events) {
      if (e.actor !== p.id || e.actorKind !== actorKind) continue;
      const row = byId.get(e.rowId);
      if (!row) continue;
      const lost = lostAbility(before, after, p, row, e);
      if (lost) note(lost);
    }
    // Lo que creó en la ventana: ¿podría seguir creando en esa tabla?
    for (const r of input.rows) {
      const mine = p.external ? r.created_by_app_user === p.id : r.created_by === p.id;
      if (!mine || r.created_at < sinceIso) continue;
      if (canCreateIn(before, r.tracker) && !canCreateIn(after, r.tracker))
        note(`registrar filas nuevas en ${r.tracker}`);
    }

    const missingAttributes = requiredAttributes(after.permissions).filter(
      (a) => !String(p.attributes[a] ?? '').trim(),
    );
    if (removed || tables.length || blocked || missingAttributes.length)
      people.push({
        id: p.id,
        name: p.name,
        external: Boolean(p.external),
        roleKey: p.roleKey,
        roleName: savedRole.name,
        removed,
        tables,
        blocked,
        examples,
        missingAttributes,
      });
  }

  people.sort((a, b) => Number(b.removed) - Number(a.removed) || b.blocked - a.blocked);
  return {
    days: input.days,
    changedRoles,
    removedRoles,
    people,
    totals: {
      people: people.length,
      losing: people.filter((x) => x.tables.some((t) => t.after < t.before)).length,
      gaining: people.filter((x) => x.tables.some((t) => t.after > t.before)).length,
      blocked: people.reduce((s, x) => s + x.blocked, 0),
      outside: people.filter((x) => x.removed).length,
    },
  };
}

// ---------------------------------------------------------------------------
// Carga: la gente, las filas y lo que hizo, de UNA app (cliente del espacio).
// ---------------------------------------------------------------------------

const MAX_ROWS_PER_TABLE = 5000;
const MAX_EVENTS = 10_000;

export async function rehearseAppPermissions(
  db: SupabaseClient,
  appId: string,
  saved: RoleDraft[],
  draft: RoleDraft[],
  days = 30,
): Promise<PermissionsRehearsal> {
  const since = new Date(Date.now() - Math.min(Math.max(days, 1), 90) * 86_400_000);
  const [{ data: members, error: mErr }, { data: externals, error: xErr }] = await Promise.all([
    db.from('custom_app_members').select('user_id, role_key, attributes').eq('app_id', appId),
    db
      .from('custom_app_users')
      .select('id, name, role_key, attributes, status')
      .eq('app_id', appId)
      .neq('status', 'disabled'),
  ]);
  if (mErr) throw mErr;
  if (xErr) throw xErr;
  const memberRows = (members ?? []) as Array<{
    user_id: string;
    role_key: string;
    attributes: Record<string, string>;
  }>;
  const names = new Map<string, string>();
  if (memberRows.length) {
    const { data } = await db
      .from('users')
      .select('id, name, email')
      .in(
        'id',
        memberRows.map((m) => m.user_id),
      );
    for (const u of (data ?? []) as Array<{ id: string; name: string | null; email: string }>)
      names.set(u.id, u.name || u.email);
  }
  const people: RehearsalPerson[] = [
    ...memberRows.map((m) => ({
      id: m.user_id,
      name: names.get(m.user_id) ?? 'Persona del equipo',
      attributes: m.attributes ?? {},
      roleKey: m.role_key,
    })),
    ...(
      (externals ?? []) as Array<{
        id: string;
        name: string;
        role_key: string;
        attributes: Record<string, string>;
      }>
    ).map((u) => ({
      id: u.id,
      name: u.name,
      attributes: u.attributes ?? {},
      external: true,
      roleKey: u.role_key,
    })),
  ];

  // Sólo las tablas que nombran los roles tocados: es lo único que puede cambiar.
  const slugs = new Set<string>();
  for (const r of [...saved, ...draft])
    for (const slug of Object.keys(parsePermissions(r.permissions).tables)) slugs.add(slug);
  const rows: RehearsalRow[] = [];
  if (slugs.size) {
    const { data: trackers, error: tErr } = await db
      .from('trackers')
      .select('id, slug')
      .in('slug', [...slugs]);
    if (tErr) throw tErr;
    for (const t of (trackers ?? []) as Array<{ id: string; slug: string }>) {
      const { data, error } = await db
        .from('tracker_rows')
        .select('id, label, values, created_by, created_by_app_user, created_at')
        .eq('tracker_id', t.id)
        .order('updated_at', { ascending: false })
        .limit(MAX_ROWS_PER_TABLE);
      if (error) throw error;
      for (const r of (data ?? []) as Array<Omit<RehearsalRow, 'tracker'>>)
        rows.push({ ...r, tracker: t.slug, values: r.values ?? {} });
    }
  }

  const events: RehearsalEvent[] = [];
  const ids = people.map((p) => p.id);
  if (ids.length) {
    const { data, error } = await db
      .from('custom_view_events')
      .select('tracker_row_id, actor, actor_kind, kind, action_id, changes')
      .in('actor', ids)
      .gte('created_at', since.toISOString())
      .not('tracker_row_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(MAX_EVENTS);
    if (error) throw error;
    for (const e of (data ?? []) as Array<{
      tracker_row_id: string;
      actor: string;
      actor_kind: 'member' | 'app_user' | null;
      kind: string;
      action_id: string | null;
      changes: Record<string, unknown> | null;
    }>)
      events.push({
        rowId: e.tracker_row_id,
        actor: e.actor,
        actorKind: e.actor_kind ?? 'member',
        kind: e.kind,
        actionId: e.action_id,
        fields: Object.keys(e.changes ?? {}),
      });
  }

  return rehearsePermissions({ saved, draft, people, rows, events, since, days });
}

/** El resumen en palabras, para el editor y para el chat. */
export function describePermissionsRehearsal(r: PermissionsRehearsal): string {
  if (!r.changedRoles.length && !r.removedRoles.length) return 'No cambiaste ningún permiso.';
  if (!r.people.length)
    return `Ninguna persona con estos roles notaría el cambio con lo que pasó en los últimos ${r.days} días.`;
  const lines: string[] = [];
  const t = r.totals;
  if (t.outside)
    lines.push(
      `${t.outside} ${t.outside === 1 ? 'persona queda' : 'personas quedan'} FUERA de la app porque su rol se borra.`,
    );
  if (t.losing)
    lines.push(
      `${t.losing} ${t.losing === 1 ? 'persona deja' : 'personas dejan'} de ver filas que hoy ve.`,
    );
  if (t.gaining)
    lines.push(
      `${t.gaining} ${t.gaining === 1 ? 'persona empieza' : 'personas empiezan'} a ver filas nuevas.`,
    );
  if (t.blocked)
    lines.push(
      `${t.blocked} ${t.blocked === 1 ? 'cosa' : 'cosas'} que hicieron en los últimos ${r.days} días ya no se podrían hacer.`,
    );
  const missing = r.people.filter((p) => p.missingAttributes.length);
  if (missing.length)
    lines.push(
      `${missing.length} ${missing.length === 1 ? 'persona no tiene' : 'personas no tienen'} el dato que el rol pide (${[...new Set(missing.flatMap((p) => p.missingAttributes))].join(', ')}): no verían ninguna fila.`,
    );
  return lines.join('\n');
}
