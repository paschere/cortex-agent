import { describe, expect, it } from 'vitest';
import { type HistoryEvent, describeRehearsal, rehearseRuleOn, replayHistory } from './rehearse';

const since = new Date('2026-12-10T00:00:00Z');
const tracker = {
  id: 't1',
  slug: 'guias',
  name: 'Guías',
  fields: [
    { key: 'guia', label: 'Guía', type: 'text' },
    { key: 'estado', label: 'Estado', type: 'select', options: ['Pendiente', 'OK', 'Rechazado'] },
    { key: 'kilos', label: 'Kilos', type: 'number' },
  ],
} as never;

const rows = [
  {
    id: 'a',
    label: 'G-1',
    values: { guia: 'G-1', estado: 'OK', kilos: 900 },
    created_at: '2026-12-11T10:00:00Z',
  },
  {
    id: 'b',
    label: 'G-2',
    values: { guia: 'G-2', estado: 'Rechazado', kilos: 100 },
    created_at: '2026-12-01T10:00:00Z',
  },
];
const events: HistoryEvent[] = [
  {
    rowId: 'a',
    at: '2026-12-12T10:00:00Z',
    kind: 'edit' as const,
    changes: { kilos: { from: 400, to: 900 } },
  },
  {
    rowId: 'a',
    at: '2026-12-13T10:00:00Z',
    kind: 'action' as const,
    actionId: 'aprobar',
    changes: { estado: { from: 'Pendiente', to: 'OK' } },
  },
  {
    rowId: 'b',
    at: '2026-12-05T10:00:00Z',
    kind: 'edit' as const,
    changes: { kilos: { from: 50, to: 100 } },
  },
  {
    rowId: 'b',
    at: '2026-12-14T10:00:00Z',
    kind: 'edit' as const,
    changes: { estado: { from: 'Pendiente', to: 'Rechazado' } },
  },
];

describe('replayHistory', () => {
  it('rebuilds each moment backwards from today, only inside the window', () => {
    const r = replayHistory(rows, events, since);
    expect(r.map((x) => `${x.rowId}:${x.kind}`)).toEqual([
      'a:created',
      'a:changed',
      'a:changed',
      'b:changed',
    ]);
    // Al crearse, G-1 tenía 400 kilos y estaba pendiente.
    expect(r[0]?.after).toMatchObject({ kilos: 400, estado: 'Pendiente' });
    expect(r[2]?.before).toMatchObject({ estado: 'Pendiente', kilos: 900 });
    expect(r[2]?.after).toMatchObject({ estado: 'OK' });
  });
});

describe('rehearseRuleOn', () => {
  const replay = replayHistory(rows, events, since);
  const cuandoOk = {
    trigger: { type: 'row_updated', tracker: 'guias', field: 'estado', to: 'OK' },
    conditions: [],
    actions: [{ type: 'notify', to: 'admins', message: 'Guía {{guia}} aprobada' }],
  } as never;
  const conKilos = {
    trigger: { type: 'row_updated', tracker: 'guias', field: 'estado', to: 'OK' },
    conditions: [{ op: 'gt', field: 'kilos', value: 1000 }],
    actions: [{ type: 'notify', to: 'admins', message: 'Guía {{guia}} aprobada' }],
  } as never;

  it('counts the real runs and gives examples', () => {
    const r = rehearseRuleOn(cuandoOk, replay, tracker, { appName: 'App', days: 7, since });
    expect(r.fires).toBe(1);
    expect(r.examples[0]?.label).toBe('G-1');
    expect(r.seen).toEqual({ created: 1, changed: 3 });
  });

  it('compares a draft against today: what stops running', () => {
    const r = rehearseRuleOn(conKilos, replay, tracker, {
      appName: 'App',
      days: 7,
      since,
      compareTo: cuandoOk,
    });
    expect(r.fires).toBe(0);
    expect(r.compare).toMatchObject({ fires: 1, onlyOldCount: 1, onlyNewCount: 0 });
    expect(describeRehearsal(r)).toContain('Dejaría de correr 1 vez');
  });

  it('says when the trigger cannot be replayed', () => {
    const r = rehearseRuleOn(
      {
        trigger: { type: 'schedule', every: 'day', at: '08:00' },
        conditions: [],
        actions: [],
      } as never,
      replay,
      tracker,
      { appName: 'App', days: 7, since },
    );
    expect(r.fires).toBe(0);
    expect(r.notes[0]).toContain('no lo puede repetir');
  });
});
