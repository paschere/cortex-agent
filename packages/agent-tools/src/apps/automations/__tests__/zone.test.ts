import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { createFakeSupabase } from '../../../tenancy/__tests__/fake-postgrest';
import { createOrgScopedClient } from '../../../tenancy/scoped-client';
import { geofenceSchema } from '../../geofence';
import { renderRaw, renderText } from '../engine';
import { automationInputSchema, structuralProblems } from '../spec';
import { executeRun } from '../run';
import { decideZone } from '../zone-run';

const d = 0.001;
const plataforma = geofenceSchema.parse({
  id: 'plataforma_carga',
  name: 'Plataforma de carga',
  lat: 4.69,
  lng: -74.137,
  radiusM: 200,
  marginM: 10,
  polygon: [
    [4.69 - d, -74.137 - d],
    [4.69 - d, -74.137 + d],
    [4.69 + d, -74.137 + d],
    [4.69 + d, -74.137 - d],
  ],
});
const action = (over: Record<string, unknown> = {}) => {
  const parsed = automationInputSchema.parse({
    name: 'x',
    trigger: { type: 'row_created', tracker: 'equipos_usados' },
    actions: [
      { type: 'check_zone', zoneField: 'zona', outsideField: 'fuera_de_zona', locationField: 'ubicacion', ...over },
    ],
  });
  return parsed.actions[0] as Extract<(typeof parsed.actions)[number], { type: 'check_zone' }>;
};

describe('check_zone', () => {
  it('dentro: deja la zona y «No»', () => {
    const out = decideZone(action(), [plataforma], { lat: 4.69, lng: -74.137, accuracyM: 10 });
    expect(out).toMatchObject({ status: 'inside', zoneName: 'Plataforma de carga' });
    expect(out.patch).toMatchObject({ zona: 'Plataforma de carga', fuera_de_zona: 'No' });
    expect(out.patch.ubicacion).toBe('4.69,-74.137');
  });
  it('fuera: marca «Sí» y deja trabajar (sólo marca)', () => {
    const out = decideZone(action(), [plataforma], { lat: 4.75, lng: -74.1, accuracyM: 8 });
    expect(out.status).toBe('outside');
    expect(out.patch).toMatchObject({ zona: 'Fuera de zona', fuera_de_zona: 'Sí' });
  });
  it('sin posición reciente o muy borrosa: «Sin señal», no «fuera»', () => {
    expect(decideZone(action(), [plataforma], null).patch.fuera_de_zona).toBe('Sin señal');
    expect(decideZone(action(), [plataforma], { lat: 4.8, lng: -74.0, accuracyM: 900 }).status).toBe('unknown');
  });
  it('valores propios y zonas acotadas', () => {
    const a = action({ outsideValue: 'FUERA', zones: ['otra'] });
    expect(decideZone(a, [plataforma], { lat: 4.69, lng: -74.137, accuracyM: 5 }).patch.fuera_de_zona).toBe('FUERA');
  });
});

describe('forma y problemas', () => {
  it('onShift en los avisos y check_zone pasan el esquema', () => {
    const r = automationInputSchema.safeParse({
      name: 'a',
      trigger: { type: 'row_updated', tracker: 'vuelos', field: 'estado', to: 'Aterrizó' },
      actions: [
        { type: 'notify_member', roles: ['operario'], onShift: true, title: 'Llegó {{numero_vuelo}}' },
        { type: 'notify_app_user', to: { role: 'operario' }, onShift: true, title: 'Llegó' },
      ],
    });
    expect(r.success).toBe(true);
  });
  it('check_zone sin dónde escribir o sin fila se rechaza', () => {
    const none = automationInputSchema.parse({
      name: 'x',
      trigger: { type: 'row_created', tracker: 'tabla_x' },
      actions: [{ type: 'check_zone' }],
    });
    expect(structuralProblems(none).join(' ')).toMatch(/al menos un campo/);
    const sched = automationInputSchema.parse({
      name: 'x',
      trigger: { type: 'schedule', cadence: 'daily', hour: 8 },
      actions: [{ type: 'check_zone', zoneField: 'z' }],
    });
    expect(structuralProblems(sched).join(' ')).toMatch(/necesita una fila|no hay fila/);
  });
  it('{{fila}} da la relación a la fila y {{hora}} la hora de Bogotá', () => {
    const ctx = { after: { numero: 'AV1' }, label: 'AV1', rowId: 'abc' };
    expect(JSON.parse(renderRaw('{{fila}}', ctx))).toEqual({ id: 'abc', label: 'AV1' });
    expect(renderText('{{hora}}', ctx)).toMatch(/^\d{2}:\d{2}$/);
    // un campo propio llamado «fila» o «hora» manda
    expect(renderRaw('{{hora}}', { after: { hora: '07:15' } })).toBe('07:15');
  });
});

describe('la regla completa, con la app como viene de la base', () => {
  it('marca la zona y sigue con las demás acciones', async () => {
    const org = 'org-a';
    const at = '2026-10-28T15:00:00.000Z';
    const own = { organization_id: org, created_at: at, updated_at: at, created_by: 'u1' };
    const text = (key: string) => ({ key, label: key, type: 'text' });
    const after = { numero: 'AV1', sitio: '4.69,-74.137' };
    const tables: Record<string, Record<string, unknown>[]> = {
      trackers: [
        { id: 't1', slug: 'vuelos', name: 'Vuelos', description: '', duplicates: null, fields: ['numero', 'sitio', 'zona'].map(text), ...own },
        { id: 't2', slug: 'atenciones', name: 'Atenciones', description: '', duplicates: null, fields: ['numero', 'zona'].map(text), ...own },
      ],
      tracker_rows: [{ id: 'r1', tracker_id: 't1', label: 'AV1', values: after, ...own }],
      custom_apps: [
        { id: 'app-1', organization_id: org, slug: 'op', name: 'Op', icon: '', status: 'published', archived_at: null, location: { enabled: true, geofences: [plataforma] } },
      ],
      custom_app_automations: [
        {
          id: 'rule', app_id: 'app-1', name: 'x', enabled: true, conditions: [], failures: 0, ...own,
          trigger: { type: 'row_created', tracker: 'vuelos' },
          actions: [
            { type: 'check_zone', from: 'sitio', zoneField: 'zona' },
            { type: 'create_row', tracker: 'atenciones', values: { numero: '{{numero}}', zona: '{{zona}}' } },
          ],
        },
      ],
      custom_app_automation_runs: [
        {
          id: 'run', organization_id: org, app_id: 'app-1', automation_id: 'rule', trigger_ref: 'x', status: 'queued', attempts: 0, next_attempt_at: at,
          event: { kind: 'row_created', trackerId: 't1', rowId: 'r1', before: null, after, label: 'AV1', version: 'v1', actor: { kind: 'system', id: null }, chain: [], depth: 0 },
          result: [], error: null, ask_cortex_calls: 0, idempotency_key: 'k', created_at: at,
        },
      ],
      custom_app_screens: [], custom_app_roles: [], custom_app_users: [], custom_app_members: [], custom_view_events: [],
      users: [{ id: 'u1', organization_id: org, role: 'org_admin', email: 'a@a.co' }],
    };
    const db = createOrgScopedClient(createFakeSupabase(tables).client as unknown as SupabaseClient, org);
    const out = await executeRun(db, 'run', org, {
      now: () => new Date(at), baseUrl: 'https://cortex.test', signingSecret: 's',
      sendEmail: async () => ({ sent: true }), notifyMembers: async () => 0, pushAppUsers: async () => [],
      askCortex: async () => ({ summary: 'ok', staged: 0 }),
    });
    expect(tables.custom_app_automation_runs?.[0]?.error ?? null).toBeNull();
    expect(out.status).toBe('succeeded');
    expect(tables.tracker_rows?.find((r) => r.tracker_id === 't2')?.values).toMatchObject({ numero: 'AV1', zona: 'Plataforma de carga' });
  });
});
