import { describe, expect, it } from 'vitest';
import { repeatedPayables } from './rules';
import { runAccountingReview } from './run';
import type { ReviewPayable } from './types';

const pay = (id: string, over: Partial<ReviewPayable> = {}): ReviewPayable => ({
  id,
  source: 'correo',
  docNumber: `FE-${id}`,
  supplierTaxId: '900555111',
  supplierName: 'Papelería El Punto S.A.S.',
  currency: 'COP',
  total: 2_380_000,
  issuedOn: '2026-11-20',
  status: 'recibida',
  ...over,
});

describe('revisor: facturas de proveedor repetidas', () => {
  it('mismo número y proveedor, una sin NIT: gravedad alta', () => {
    const f = repeatedPayables([
      pay('a', { docNumber: 'FE-1203' }),
      pay('b', { docNumber: 'FE 1203', supplierTaxId: null, source: 'documento' }),
    ]);
    expect(f).toHaveLength(1);
    expect(f[0]?.severity).toBe('alta');
    expect(f[0]?.key).toBe('payable_repeat:a:b');
    expect(f[0]?.amount).toBe(2_380_000);
    expect(f[0]?.title).toContain('dos veces en Por pagar');
  });

  it('mismo día y valor con otro número: media; alta si una ya se pagó', () => {
    const open = repeatedPayables([pay('a'), pay('b')]);
    expect(open.map((x) => x.severity)).toEqual(['media']);
    const paid = repeatedPayables([pay('a', { status: 'pagada' }), pay('b')]);
    expect(paid[0]?.severity).toBe('alta');
    expect(paid[0]?.detail).toContain('Una ya está pagada');
  });

  it('no marca otro proveedor, otro valor, rechazadas ni montos chicos', () => {
    expect(repeatedPayables([pay('a'), pay('b', { supplierTaxId: '800111222' })])).toEqual([]);
    expect(repeatedPayables([pay('a'), pay('b', { total: 2_400_000 })])).toEqual([]);
    expect(repeatedPayables([pay('a'), pay('b', { status: 'rechazada' })])).toEqual([]);
    expect(repeatedPayables([pay('a', { total: 50_000 }), pay('b', { total: 50_000 })])).toEqual(
      [],
    );
    // Mismo número pero valores que no se parecen: es otra cosa.
    expect(
      repeatedPayables([
        pay('a', { docNumber: 'FE-9', issuedOn: '2026-01-01' }),
        pay('b', { docNumber: 'FE-9', total: 9_000_000, supplierTaxId: null }),
      ]),
    ).toEqual([]);
  });

  it('un cobro fijo repetido muchas veces no se compara par a par', () => {
    const many = Array.from({ length: 13 }, (_, i) => pay(`r${String(i).padStart(2, '0')}`));
    expect(repeatedPayables(many)).toEqual([]);
  });

  it('entra a la corrida y se puede silenciar', () => {
    const input = {
      invoices: [],
      movements: [],
      today: '2026-12-14',
      payables: [pay('a'), pay('b')],
    };
    expect(runAccountingReview(input).byRule.payable_repeated).toBe(1);
    const silenced = runAccountingReview({ ...input, dismissals: new Set(['payable_repeat:a:b']) });
    expect(silenced.findings).toEqual([]);
    expect(silenced.dismissed).toBe(1);
  });
});
