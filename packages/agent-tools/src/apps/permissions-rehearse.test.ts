import { describe, expect, it } from 'vitest';
import {
  type RehearsalPerson,
  type RoleDraft,
  describePermissionsRehearsal,
  rehearsePermissions,
} from './permissions-rehearse';

const since = new Date('2026-12-01T00:00:00Z');
const operario: RoleDraft = {
  key: 'operario',
  name: 'Operario',
  permissions: {
    tables: { vuelos: { read: 'all', create: true, edit: 'all', actions: ['iniciar'] } },
    export: false,
  },
};
const cliente: RoleDraft = {
  key: 'cliente',
  name: 'Cliente',
  permissions: {
    tables: {
      guias: {
        read: { field: 'cliente', equals: '$user.cliente' },
        create: false,
        edit: 'none',
        actions: [],
      },
    },
    export: false,
  },
};
const row = (
  id: string,
  tracker: string,
  values: Record<string, string | number>,
  by: string | null = null,
) => ({
  id,
  tracker,
  label: id,
  values,
  created_by: by,
  created_by_app_user: null,
  created_at: '2026-12-10T00:00:00Z',
});
const rows = [
  row('v1', 'vuelos', {}, 'ana'),
  row('v2', 'vuelos', {}),
  row('g1', 'guias', { cliente: 'Andina' }),
  row('g2', 'guias', { cliente: 'Polar' }),
];
const people: RehearsalPerson[] = [
  { id: 'ana', name: 'Ana Ríos', attributes: {}, roleKey: 'operario' },
  {
    id: 'cx1',
    name: 'Carlos Peña',
    attributes: { cliente: 'Andina' },
    roleKey: 'cliente',
    external: true,
  },
  { id: 'cx2', name: 'Lina Mora', attributes: {}, roleKey: 'cliente', external: true },
];
const events = [
  {
    rowId: 'v2',
    actor: 'ana',
    actorKind: 'member' as const,
    kind: 'action',
    actionId: 'iniciar',
    fields: [],
  },
  {
    rowId: 'v2',
    actor: 'ana',
    actorKind: 'member' as const,
    kind: 'edit',
    actionId: null,
    fields: ['estado'],
  },
];

describe('rehearsePermissions', () => {
  it('sin cambios no hay nadie afectado', () => {
    const r = rehearsePermissions({
      saved: [operario],
      draft: [operario],
      people,
      rows,
      events,
      since,
      days: 30,
    });
    expect(r.people).toEqual([]);
    expect(describePermissionsRehearsal(r)).toBe('No cambiaste ningún permiso.');
  });

  it('pasar a «solo lo suyo» sin botones: deja de ver filas y pierde lo que hizo', () => {
    const recortado: RoleDraft = {
      ...operario,
      permissions: {
        tables: { vuelos: { read: 'own', create: false, edit: 'own', actions: [] } },
        export: false,
      },
    };
    const r = rehearsePermissions({
      saved: [operario],
      draft: [recortado],
      people,
      rows,
      events,
      since,
      days: 30,
    });
    const ana = r.people[0];
    expect(ana?.tables).toEqual([{ tracker: 'vuelos', before: 2, after: 1 }]);
    // iniciar en v2 + editar v2 + crear v1
    expect(ana?.blocked).toBe(3);
    expect(r.totals).toMatchObject({ losing: 1, blocked: 3 });
  });

  it('borrar un rol deja a su gente fuera de la app', () => {
    const r = rehearsePermissions({
      saved: [operario, cliente],
      draft: [operario],
      people,
      rows,
      events,
      since,
      days: 30,
    });
    expect(r.removedRoles).toEqual(['cliente']);
    expect(r.people.filter((p) => p.removed).map((p) => p.name)).toEqual([
      'Carlos Peña',
      'Lina Mora',
    ]);
    expect(describePermissionsRehearsal(r)).toContain('FUERA de la app');
  });

  it('avisa a quién le falta el dato que el rol pide', () => {
    const conExport: RoleDraft = {
      ...cliente,
      permissions: { ...cliente.permissions, export: true },
    };
    const r = rehearsePermissions({
      saved: [cliente],
      draft: [conExport],
      people,
      rows,
      events,
      since,
      days: 30,
    });
    expect(r.people.map((p) => [p.name, p.missingAttributes])).toEqual([
      ['Lina Mora', ['cliente']],
    ]);
  });
});
