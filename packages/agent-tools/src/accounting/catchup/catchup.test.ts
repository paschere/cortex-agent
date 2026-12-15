import { describe, expect, it } from 'vitest';
import { buildCatchup } from './build';
import { buildRecommendations } from './recommend';
import type { CatchupInput } from './types';

const today = '2026-12-15';
const clean: CatchupInput = {
  today,
  programs: [{ provider: 'siigo', name: 'Siigo', lastRunAt: '2026-12-15T05:00:00Z', status: 'ok', error: null }],
  bank: { accounts: [{ name: 'Bancolombia', lastDate: '2026-12-10' }], unmatched: { count: 0, amount: 0 } },
  uncategorized: { byMonth: [] },
  duplicates: { open: 0, countingTwice: 0 },
  review: { open: 0, high: 0, money: 0 },
  unsupported: { count: 0, amount: 0, oldestOn: null },
  crosscheck: { programName: 'Siigo', runOn: today, over: 0, compared: 8, unavailable: 0, worst: [] },
  close: {
    lastClosed: '2026-11',
    periods: [{ period: '2026-11', status: 'cerrado', ready: true, pending: 0, total: 15, missing: [] }],
  },
};

describe('buildCatchup', () => {
  it('todo en orden: 100 %, nada pendiente y la fecha de cierre', () => {
    const plan = buildCatchup(clean);
    expect(plan).toMatchObject({ percent: 100, closedThrough: '2026-11-30', reconciledThrough: '2026-12-10' });
    expect(plan.steps).toEqual([]);
    expect(plan.done.length).toBeGreaterThan(5);
  });

  it('arma pasos concretos, en orden, con plata y enlace', () => {
    const plan = buildCatchup({
      ...clean,
      programs: [{ provider: 'siigo', name: 'Siigo', lastRunAt: '2026-12-08T05:00:00Z', status: 'ok', error: null }],
      bank: {
        accounts: [{ name: 'Bancolombia', lastDate: '2026-11-12' }],
        unmatched: { count: 8, amount: 12_500_000 },
      },
      uncategorized: { byMonth: [{ period: '2026-11', count: 14, amount: 3_200_000 }] },
      duplicates: { open: 2, countingTwice: 1 },
      close: {
        lastClosed: '2026-09',
        periods: [
          { period: '2026-10', status: 'abierto', ready: true, pending: 0, total: 15, missing: [] },
          { period: '2026-11', status: 'abierto', ready: false, pending: 5, total: 15, missing: ['a', 'b', 'c', 'd', 'e'] },
        ],
      },
    });
    expect(plan.steps.map((s) => s.title)).toEqual([
      'Sincroniza Siigo',
      'Concilia Bancolombia hasta el 30 de noviembre',
      'Asocia 8 abonos del banco a su factura',
      'Categoriza 14 movimientos de noviembre',
      'Resuelve 2 posibles duplicados',
      'Cierra octubre',
      'Faltan 5 tareas para cerrar noviembre',
    ]);
    expect(plan.steps.map((s) => s.order)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const cat = plan.steps.find((s) => s.key === 'uncategorized')!;
    expect(cat).toMatchObject({ count: 14, amount: 3_200_000, href: '/finance' });
    expect(cat.action?.toolId).toBe('ledger.categorize_pending');
    expect(plan.steps.find((s) => s.title === 'Cierra octubre')?.action?.input).toEqual({ period: '2026-10', action: 'cerrar' });
    expect(plan.moneyAtStake).toBe(15_700_000);
    expect(plan.percent).toBeLessThan(60);
    expect(plan.closedThrough).toBe('2026-09-30');
    expect(plan.reconciledThrough).toBe('2026-11-12');
  });

  it('una fuente que no se pudo leer no cuenta como resuelta', () => {
    const plan = buildCatchup({ ...clean, review: undefined, bank: undefined });
    expect(plan.unreadable.map((u) => u.key)).toEqual(['bank_statements', 'bank_unmatched', 'review']);
    expect(plan.steps).toEqual([]);
    expect(plan.reconciledThrough).toBeNull();
  });

  it('un cuadre viejo no se da por bueno', () => {
    const plan = buildCatchup({ ...clean, crosscheck: { ...clean.crosscheck!, runOn: '2026-12-01' } });
    expect(plan.unreadable.map((u) => u.key)).toContain('crosscheck');
  });
});

describe('buildRecommendations', () => {
  it('concentración de cartera, mora grave, soporte, impuestos y por pagar', () => {
    const recs = buildRecommendations({
      today,
      overdue: [
        { client: 'Coltrans', balance: 50_000_000, daysOverdue: 120 },
        { client: 'Tranex', balance: 30_000_000, daysOverdue: 40 },
        { client: 'Otro', balance: 5_000_000, daysOverdue: 10 },
      ],
      unsupported: { count: 3, amount: 2_000_000, oldestOn: '2026-10-02' },
      taxes: [{ title: 'IVA bimestral', dueOn: '2026-12-17' }, { title: 'Renta', dueOn: '2027-04-10' }],
      payables: [
        { supplier: 'A', amount: 1_000_000, dueOn: '2026-12-12' },
        { supplier: 'B', amount: 2_000_000, dueOn: '2026-12-18' },
        { supplier: 'C', amount: 9_000_000, dueOn: '2027-01-30' },
      ],
    });
    const keys = recs.map((r) => r.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        'cartera-concentrada',
        'cartera-mora-grave',
        'gastos-sin-soporte',
        'impuesto:IVA bimestral:2026-12-17',
        'por-pagar-vencido',
        'por-pagar-semana',
      ]),
    );
    expect(keys.some((k) => k.includes('Renta'))).toBe(false);
    expect(recs.every((r) => r.source.length > 5)).toBe(true);
    expect(recs[0]?.tone).toBe('bad');
    expect(recs.find((r) => r.key === 'cartera-mora-grave')?.title).toContain('$ 50.000.000');
  });

  it('sin datos no recomienda nada', () => {
    expect(buildRecommendations({ today })).toEqual([]);
  });
});
