import { describe, expect, it } from 'vitest';
import { comparePromised, contractExpected, monthsStarted } from './compare';

const money = (n: number) => `$${Math.round(n)}`;
const base = { clientId: null, currency: 'COP' };
const contract = (o: Record<string, unknown>) => ({
  id: 'c1',
  title: 'Contrato de soporte',
  partyName: 'Nexa SAS',
  taxId: '900123456',
  value: 1_000_000,
  valueNote: 'mensual',
  startOn: '2026-01-15',
  endOn: null,
  ...base,
  ...o,
});
const invoice = (total: number, issuedOn: string, o: Record<string, unknown> = {}) => ({
  partyName: 'NEXA S.A.S.',
  taxId: '900123456-1',
  total,
  issuedOn,
  ...base,
  ...o,
});

describe('meses corridos', () => {
  it('cuenta el mes empezado', () => {
    expect(monthsStarted('2026-01-15', '2026-02-14')).toBe(1);
    expect(monthsStarted('2026-01-15', '2026-02-15')).toBe(2);
    expect(monthsStarted('2026-01-15', '2026-01-10')).toBe(0);
  });
});

describe('lo que un contrato ya debía facturar', () => {
  it('mensual: valor por meses corridos, hasta el fin', () => {
    expect(contractExpected(contract({}), '2026-03-20').expected).toBe(3_000_000);
    expect(contractExpected(contract({ endOn: '2026-02-28' }), '2026-06-01').expected).toBe(
      2_000_000,
    );
  });
  it('valor total: prorrateo si está en curso, todo si terminó, nada si no ha empezado', () => {
    const c = { valueNote: null, value: 1_200_000, startOn: '2026-01-01', endOn: '2026-12-31' };
    expect(contractExpected(contract(c), '2027-01-05').expected).toBe(1_200_000);
    expect(contractExpected(contract(c), '2026-07-02').expected).toBe(600_000);
    expect(contractExpected(contract({ ...c, startOn: '2026-09-01' }), '2026-07-02').expected).toBe(
      0,
    );
  });
  it('sin fechas no se inventa cuánto tocaba', () => {
    expect(
      contractExpected(contract({ valueNote: null, startOn: null }), '2026-07-02').expected,
    ).toBe(null);
    expect(contractExpected(contract({ valueNote: null }), '2026-07-02').expected).toBe(null);
  });
});

describe('prometido contra facturado', () => {
  it('falta facturar: junta al cliente por NIT aunque el nombre y el DV cambien', () => {
    const r = comparePromised({
      contracts: [contract({})],
      quotes: [],
      invoices: [
        invoice(1_000_000, '2026-01-20'),
        invoice(1_000_000, '2026-02-20'),
        invoice(500_000, '2025-12-01'),
      ],
      today: '2026-03-20',
      money,
    });
    expect(r.parties).toHaveLength(1);
    expect(r.parties[0]).toMatchObject({
      state: 'falta_facturar',
      expected: 3_000_000,
      invoiced: 2_000_000,
      gap: 1_000_000,
    });
    expect(r.totals.missing).toBe(1_000_000);
    expect(r.parties[0]?.sentence).toContain('faltan $1000000');
  });
  it('al día dentro de la tolerancia; no mezcla otro cliente ni otra moneda', () => {
    const r = comparePromised({
      contracts: [contract({})],
      quotes: [],
      invoices: [
        invoice(2_960_000, '2026-02-01'),
        invoice(9_000_000, '2026-02-01', { taxId: '800999111', partyName: 'Otro' }),
        invoice(9_000_000, '2026-02-01', { currency: 'USD' }),
      ],
      today: '2026-03-20',
      money,
    });
    expect(r.parties[0]).toMatchObject({ state: 'al_dia', invoiced: 2_960_000 });
  });
  it('facturar por adelantado no es «de más»; pasar de lo pactado sí', () => {
    const c = contract({
      valueNote: null,
      value: 1_200_000,
      startOn: '2026-01-01',
      endOn: '2026-12-31',
    });
    const ahead = comparePromised({
      contracts: [c],
      quotes: [],
      invoices: [invoice(1_200_000, '2026-02-01')],
      today: '2026-07-02',
      money,
    });
    expect(ahead.parties[0]?.state).toBe('al_dia');
    const over = comparePromised({
      contracts: [c],
      quotes: [],
      invoices: [invoice(2_000_000, '2026-02-01')],
      today: '2026-07-02',
      money,
    });
    expect(over.parties[0]?.state).toBe('facturado_de_mas');
    expect(over.totals.over).toBe(800_000);
  });
  it('cotización aceptada sin factura: espera tras los días de gracia; la ya facturada no cuenta', () => {
    const q = {
      id: 'q1',
      label: 'COT-12',
      partyName: 'Andes Ltda',
      taxId: null,
      total: 4_000_000,
      acceptedOn: '2026-03-01',
      invoiced: false,
      ...base,
    };
    const r = comparePromised({
      contracts: [],
      quotes: [
        q,
        { ...q, id: 'q2', label: 'COT-13', acceptedOn: '2026-03-18' },
        { ...q, id: 'q3', label: 'COT-9', invoiced: true },
      ],
      invoices: [],
      today: '2026-03-20',
      money,
    });
    expect(r.quotesWaiting.map((x) => x.label)).toEqual(['COT-12']);
    expect(r.parties[0]).toMatchObject({
      state: 'falta_facturar',
      expected: 4_000_000,
      gap: 4_000_000,
    });
    expect(r.parties[0]?.lines).toHaveLength(2);
  });
  it('contrato sin fechas queda «sin referencia», no como brecha', () => {
    const r = comparePromised({
      contracts: [contract({ valueNote: null, startOn: null })],
      quotes: [],
      invoices: [],
      today: '2026-03-20',
      money,
    });
    expect(r.parties[0]?.state).toBe('sin_referencia');
    expect(r.totals.missing).toBe(0);
  });
});
