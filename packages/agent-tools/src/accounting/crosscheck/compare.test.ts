import { describe, expect, it } from 'vitest';
import {
  buildCrosscheckInputs,
  compareTotals,
  describeRow,
  lastMonths,
  partyTotals,
  summarizeCrosscheck,
} from './compare';

const party = (periodo: string, cuenta: string, debito: number, credito: number, saldo: number) => ({
  periodo,
  cuenta,
  debito,
  credito,
  saldo_final: saldo,
});

describe('compareTotals', () => {
  it('cuadra dentro de la tolerancia y señala lo que la pasa', () => {
    const rows = compareTotals([
      { kind: 'cartera', period: '2026-12', cortex: 10_050_000, program: 10_000_000 },
      { kind: 'cartera', period: '2026-12', cortex: 12_000_000, program: 10_000_000 },
      { kind: 'ventas', period: '2026-11', cortex: 100_000_000, program: 97_000_000 },
    ]);
    expect(rows.map((r) => r.status)).toEqual(['ok', 'diferencia', 'ok']);
    expect(rows[1]?.diff).toBe(2_000_000);
  });

  it('lo que el programa no da queda «no disponible», nunca en cero', () => {
    const [row] = compareTotals([
      { kind: 'compras', period: '2026-12', cortex: 5_000_000, program: null, note: 'sin dato' },
    ]);
    expect(row).toMatchObject({ status: 'no_disponible', diff: null });
  });
});

describe('summarizeCrosscheck', () => {
  it('cuenta y ordena por la diferencia mayor', () => {
    const rows = compareTotals([
      { kind: 'cartera', period: '2026-12', cortex: 5_000_000, program: 1_000_000 },
      { kind: 'por_pagar', period: '2026-12', cortex: 9_000_000, program: 1_000_000 },
      { kind: 'ventas', period: '2026-12', cortex: 1, program: null },
      { kind: 'compras', period: '2026-12', cortex: 1_000_000, program: 1_000_000 },
    ]);
    const s = summarizeCrosscheck(rows);
    expect(s).toMatchObject({ compared: 3, unavailable: 1, over: 2 });
    expect(s.worst[0]?.kind).toBe('por_pagar');
  });
});

describe('buildCrosscheckInputs', () => {
  const today = '2026-12-15';
  const months = lastMonths(today, 3);
  const receivables = partyTotals(
    [
      party('2026-11', '13050501', 80_000_000, 70_000_000, 30_000_000),
      party('2026-12', '13050501', 20_000_000, 5_000_000, 45_000_000),
      party('2026-12', '13050502', 1_000_000, 0, 1_000_000),
      party('2026-12', '2205050', 0, 9_000_000, -9_000_000),
    ],
    ['1305'],
  );
  const payables = partyTotals([party('2026-12', '22050501', 0, 9_000_000, -9_000_000)], ['2205', '2335']);

  it('arma ventas por mes, cartera y por pagar con el valor absoluto del pasivo', () => {
    const inputs = buildCrosscheckInputs({
      programName: 'Siigo',
      today,
      months,
      receivables,
      payables,
      cortex: {
        salesByMonth: new Map([['2026-12', 21_000_000]]),
        purchasesByMonth: new Map(),
        receivableBalance: 46_000_000,
        payableBalance: 9_000_000,
      },
    });
    const get = (k: string, p: string) => inputs.find((i) => i.kind === k && i.period === p);
    expect(get('ventas', '2026-12')).toMatchObject({ cortex: 21_000_000, program: 21_000_000 });
    expect(get('ventas', '2026-10')?.program).toBeNull();
    expect(get('cartera', '2026-12')).toMatchObject({ cortex: 46_000_000, program: 46_000_000 });
    expect(get('por_pagar', '2026-12')?.program).toBe(9_000_000);
  });

  it('si el programa va atrasado un mes, el saldo no se compara', () => {
    const old = partyTotals([party('2026-11', '13050501', 1, 1, 30_000_000)], ['1305']);
    const inputs = buildCrosscheckInputs({
      programName: 'Siigo',
      today,
      months,
      receivables: old,
      payables: null,
      cortex: { salesByMonth: null, purchasesByMonth: null, receivableBalance: 1, payableBalance: 1 },
    });
    const c = inputs.find((i) => i.kind === 'cartera');
    expect(c?.program).toBeNull();
    expect(c?.note).toContain('noviembre 2026');
    expect(inputs.find((i) => i.kind === 'por_pagar')?.note).toContain('no entregó');
  });

  it('describe una diferencia en pesos completos', () => {
    const [row] = compareTotals([
      { kind: 'cartera', period: '2026-12', cortex: 12_345_678, program: 10_000_000 },
    ]);
    expect(describeRow(row!, 'Siigo')).toBe(
      'Cartera: Cortex $ 12.345.678 contra Siigo $ 10.000.000 (+$ 2.345.678)',
    );
  });
});
