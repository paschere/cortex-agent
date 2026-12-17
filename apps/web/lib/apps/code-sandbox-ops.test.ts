import { describe, expect, it } from 'vitest';
import { type SbState, type SbTable, runSandboxOp } from './code-sandbox-ops';

const NOW = () => new Date('2026-12-16T15:35:00Z');

function table(partial: Partial<SbTable> & Pick<SbTable, 'rows'>): SbTable {
  return {
    name: 'T',
    fields: [],
    policy: { read: { kind: 'all' }, create: false, edit: 'none', editWhere: null, fields: null },
    actions: [],
    ...partial,
  };
}

const row = (id: string, values: Record<string, unknown>, created_by: string | null = null) => ({
  id,
  label: id,
  values,
  created_at: '2026-12-16T10:00:00Z',
  updated_at: '2026-12-16T10:00:00Z',
  created_by,
});

function state(tables: Record<string, SbTable>): SbState {
  return {
    version: 1,
    key: 'k',
    source: 'archivo',
    user: {
      id: 'op3',
      name: 'Hernán Beltrán',
      role: 'operario',
      attributes: { cliente: 'Flora' },
      ref: 'm:op3',
    },
    tables,
    people: [],
    locations: [],
    geofences: [{ id: 'z', name: 'Plataforma', lat: 4.69, lng: -74.14, radiusM: 400 }],
    zone: '-05:00',
  };
}

const run = (s: SbState, op: string, args: unknown) => runSandboxOp(s, op, args, { now: NOW });

describe('copia de prueba', () => {
  it('lee sólo lo que el rol ve y niega lo que no', () => {
    const s = state({
      prealertas: table({
        fields: [{ key: 'cliente', label: 'Cliente', type: 'text' }],
        policy: {
          read: { kind: 'equals', field: 'cliente', value: 'Flora' },
          create: true,
          edit: 'all',
          editWhere: null,
          fields: null,
        },
        rows: [row('a', { cliente: 'Flora' }), row('b', { cliente: 'Otra' })],
      }),
      salarios: table({
        policy: {
          read: { kind: 'none' },
          create: false,
          edit: 'none',
          editWhere: null,
          fields: null,
        },
        rows: [],
      }),
    });
    const q = run(s, 'tables.query', { table: 'prealertas' }).data as {
      rows: Array<{ id: string }>;
    };
    expect(q.rows.map((r) => r.id)).toEqual(['a']);
    expect(() => run(s, 'tables.query', { table: 'salarios' })).toThrow('no ve esta tabla');
    expect(() => run(s, 'tables.get', { table: 'prealertas', id: 'b' })).toThrow('ya no está');
    // Crear pone el cliente de quien mira, aunque mande otro.
    const nueva = run(s, 'tables.insert', { table: 'prealertas', values: { cliente: 'Otra' } });
    expect((nueva.data as { values: Record<string, unknown> }).values.cliente).toBe('Flora');
    expect(nueva.changed).toBe('prealertas');
  });

  it('«Tomar» respeta a quién está asignada y pone quién y cuándo', () => {
    const tomar = {
      key: 'tomar',
      label: 'Tomar',
      kind: 'claim' as const,
      field: 'atendido_por_id',
      nameField: 'atendido_por',
      statusField: 'estado',
      value: 'En atención',
      when: 'Aterrizó',
      timeField: 'tomado_hora',
      assigneesField: 'asignados_ids',
    };
    const s = state({
      vuelos: table({
        policy: {
          read: { kind: 'all' },
          create: false,
          edit: 'all',
          editWhere: null,
          fields: null,
        },
        actions: [tomar],
        rows: [
          row('v4', { estado: 'Aterrizó', asignados_ids: 'm:op3' }),
          row('v5', { estado: 'Aterrizó', asignados_ids: 'm:op1' }),
          row('v6', { estado: 'En camino', asignados_ids: 'm:op3' }),
        ],
      }),
    });
    const ok = run(s, 'tables.action', { table: 'vuelos', id: 'v4', action: 'tomar' }).data as {
      row: { values: Record<string, unknown> };
    };
    expect(ok.row.values).toMatchObject({
      estado: 'En atención',
      atendido_por_id: 'op3',
      atendido_por: 'Hernán Beltrán',
      tomado_hora: '10:35',
    });
    expect(() => run(s, 'tables.action', { table: 'vuelos', id: 'v5', action: 'tomar' })).toThrow(
      'asignada a otra persona',
    );
    expect(() => run(s, 'tables.action', { table: 'vuelos', id: 'v6', action: 'tomar' })).toThrow(
      'Ya no se puede tomar',
    );
  });

  it('Aprobar sólo lo pendiente, Rechazar guarda el motivo', () => {
    const approval = {
      field: 'estado',
      pending: 'Pendiente',
      approved: 'OK',
      rejected: 'Rechazado',
      notesField: 'motivo',
    };
    const s = state({
      guias: table({
        policy: {
          read: { kind: 'all' },
          create: false,
          edit: 'all',
          editWhere: null,
          fields: null,
        },
        actions: [
          { key: 'aprobar', label: 'Aprobar', kind: 'approve', approval },
          { key: 'rechazar', label: 'Rechazar', kind: 'reject', approval },
        ],
        rows: [row('g1', { estado: 'Pendiente' }), row('g2', { estado: 'Pendiente' })],
      }),
    });
    run(s, 'tables.action', { table: 'guias', id: 'g1', action: '__approve' });
    expect(() => run(s, 'tables.action', { table: 'guias', id: 'g1', action: 'aprobar' })).toThrow(
      'ya fue revisada',
    );
    run(s, 'tables.action', {
      table: 'guias',
      id: 'g2',
      action: 'rechazar',
      reason: 'Kilos no cuadran',
    });
    expect(s.tables.guias?.rows[1]?.values).toMatchObject({
      estado: 'Rechazado',
      motivo: 'Kilos no cuadran',
    });
  });

  it('respeta los campos del rol, lo propio y recalcula fórmulas y búsquedas', () => {
    const s = state({
      tarifas: table({ rows: [row('t1', { usd_kg: 0.5 })] }),
      guias: table({
        fields: [
          { key: 'guia', label: 'Guía', type: 'text' },
          { key: 'kilos', label: 'Kilos', type: 'number' },
          { key: 'tarifa', label: 'Tarifa', type: 'relation', tracker: 'tarifas' },
          {
            key: 'usd_kg',
            label: 'USD/kg',
            type: 'number',
            lookup: { via: 'tarifa', field: 'usd_kg' },
          },
          {
            key: 'total',
            label: 'Total',
            type: 'number',
            formula: 'kilos * usd_kg',
            computed: true,
          },
          { key: 'nota', label: 'Nota', type: 'text' },
        ],
        policy: {
          read: { kind: 'all' },
          create: true,
          edit: 'own',
          editWhere: null,
          fields: ['guia', 'kilos', 'tarifa'],
        },
        rows: [row('ajena', { guia: 'X' }, 'otro')],
      }),
    });
    const g = run(s, 'tables.insert', {
      table: 'guias',
      values: { guia: '729-1', kilos: 100, tarifa: 't1' },
    }).data as {
      id: string;
      values: Record<string, unknown>;
    };
    expect(g.values.tarifa).toBe('{"id":"t1","label":"t1"}');
    expect(g.values.usd_kg).toBe(0.5);
    expect(g.values.total).toBe(50);
    run(s, 'tables.update', { table: 'guias', id: g.id, values: { kilos: 300 } });
    expect(s.tables.guias?.rows.find((r) => r.id === g.id)?.values.total).toBe(150);
    expect(() =>
      run(s, 'tables.update', { table: 'guias', id: g.id, values: { nota: 'x' } }),
    ).toThrow('no puede escribir');
    expect(() =>
      run(s, 'tables.update', { table: 'guias', id: 'ajena', values: { kilos: 1 } }),
    ).toThrow('registraste tú');
  });

  it('dice en claro lo que no corre en la prueba', () => {
    const s = state({});
    expect(() => run(s, 'docs.scan', {})).toThrow('no lee documentos');
    expect(run(s, 'location.evaluate', { lat: 4.69, lng: -74.14 }).data).toEqual({
      zone: 'Plataforma',
      inside: true,
    });
  });
});
