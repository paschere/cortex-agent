import { describe, expect, it } from 'vitest';
import {
  compareDocNumbers,
  compareInvoices,
  compareParties,
  decideInvoices,
  docCompact,
  docDigits,
  pairKey,
  partyNameKey,
  sameTaxId,
  taxIdDigits,
} from './identity';

describe('número de documento', () => {
  it('la llave compacta de siempre', () => {
    expect(docCompact('fv 2-22')).toBe('FV222');
  });

  it('une lo que sólo cambia de escritura', () => {
    expect(compareDocNumbers('FV-2-22', 'fv 2 22')).toBe('same');
    expect(compareDocNumbers('FE-0012', 'FE12')).toBe('same');
    expect(compareDocNumbers('FV222', 'FV-2-22')).toBe('same');
  });

  it('no confunde FV-1-68 con FV-16-8', () => {
    expect(compareDocNumbers('FV-1-68', 'FV-16-8')).toBe('unsure');
    expect(docCompact('FV-1-68')).toBe(docCompact('FV-16-8'));
  });

  it('un lado sin prefijo queda en duda, no unido', () => {
    expect(compareDocNumbers('1001', 'FV-1001')).toBe('unsure');
  });

  it('prefijos o dígitos distintos son documentos distintos', () => {
    expect(compareDocNumbers('FV-1001', 'NC-1001')).toBe('different');
    expect(compareDocNumbers('FV-1001', 'FV-1002')).toBe('different');
    expect(compareDocNumbers('', 'FV-1')).toBe('different');
  });

  it('los dígitos agrupan a los candidatos', () => {
    expect(docDigits('FV-1-68')).toBe(docDigits('FV-16-8'));
    expect(docDigits('1001')).toBe(docDigits('FV-01001'));
  });
});

describe('tercero', () => {
  it('NIT con o sin DV', () => {
    expect(taxIdDigits('900.123.456-7')).toBe('900123456');
    expect(sameTaxId('900123456', '9001234567')).toBe(true);
    expect(sameTaxId('900123456', '900123457')).toBe(false);
    expect(sameTaxId(null, '900123456')).toBe(false);
  });

  it('el nombre sin sufijos societarios', () => {
    expect(partyNameKey('Coltrans S.A.S.')).toBe(partyNameKey('COLTRANS'));
  });

  it('cuatro respuestas', () => {
    expect(compareParties({ taxId: '900123456' }, { taxId: '900.123.456-7' })).toBe('same');
    expect(compareParties({ taxId: '900123456' }, { taxId: '800999111' })).toBe('different');
    expect(compareParties({ name: 'Coltrans' }, { name: 'Coltrans Carga' })).toBe('unclear');
    expect(compareParties({ taxId: '900123456' }, {})).toBe('unknown');
    expect(compareParties({ id: 'a' }, { id: 'b' })).toBe('different');
    expect(compareParties({ id: 'a', taxId: '900123456' }, { id: 'b', taxId: '9001234567' })).toBe(
      'same',
    );
  });
});

describe('dos facturas', () => {
  const base = { party: { taxId: '900123456' }, currency: 'COP', total: 1_000_000 };

  it('el CUFE manda sobre todo lo demás', () => {
    expect(
      compareInvoices(
        { ...base, cufe: 'ABC', docNumber: 'FV-1' },
        { ...base, cufe: 'abc', docNumber: 'otro' },
      ),
    ).toMatchObject({ match: 'same', reason: 'cufe' });
    expect(
      compareInvoices(
        { ...base, cufe: 'ABC', docNumber: 'FV-1' },
        { ...base, cufe: 'XYZ', docNumber: 'FV-1' },
      ).match,
    ).toBe('different');
  });

  it('mismo número y mismo tercero', () => {
    expect(
      compareInvoices({ ...base, docNumber: 'FV-1001' }, { ...base, docNumber: 'fv 1001' }),
    ).toMatchObject({ match: 'same', strength: 'strong' });
  });

  it('el mismo número de dos clientes son dos facturas', () => {
    expect(
      compareInvoices(
        { ...base, docNumber: 'FV-1001' },
        { ...base, party: { taxId: '800999111' }, docNumber: 'FV-1001' },
      ).match,
    ).toBe('different');
  });

  it('sin NIT a un lado se une, pero débil', () => {
    expect(
      compareInvoices(
        { ...base, docNumber: 'FV-1001' },
        { ...base, party: {}, docNumber: 'FV-1001' },
      ),
    ).toMatchObject({ match: 'same', strength: 'weak', reason: 'numero_sin_tercero' });
  });

  it('nombres que no coinciden van a revisión', () => {
    expect(
      compareInvoices(
        { ...base, party: { name: 'Coltrans' }, docNumber: 'FV-1001' },
        { ...base, party: { name: 'Coltrans Carga' }, docNumber: 'FV-1001' },
      ).match,
    ).toBe('review');
  });

  it('números que se confunden: se unen sólo si valen lo mismo', () => {
    expect(
      compareInvoices({ ...base, docNumber: 'FV-1-68' }, { ...base, docNumber: 'FV-16-8' }),
    ).toMatchObject({ match: 'same', strength: 'weak' });
    expect(
      compareInvoices(
        { ...base, docNumber: 'FV-1-68' },
        { ...base, total: 2_500_000, docNumber: 'FV-16-8' },
      ).match,
    ).toBe('review');
    expect(
      compareInvoices(
        { ...base, docNumber: 'FV-1-68' },
        { ...base, party: {}, docNumber: 'FV-16-8' },
      ).match,
    ).toBe('different');
  });

  it('otra moneda es otra factura', () => {
    expect(
      compareInvoices(
        { ...base, docNumber: 'FV-1' },
        { ...base, currency: 'USD', docNumber: 'FV-1' },
      ).match,
    ).toBe('different');
  });
});

describe('lo que dijo una persona', () => {
  const a = { ref: { table: 'accounting_invoices', id: '1' }, docNumber: 'FV-1', party: {} };
  const b = { ref: { table: 'document_extractions', id: '9' }, docNumber: 'FV-1', party: {} };

  it('la llave del par no depende del orden', () => {
    expect(pairKey(a.ref, b.ref)).toBe(pairKey(b.ref, a.ref));
  });

  it('manda sobre la regla', () => {
    expect(decideInvoices(a, b).match).toBe('same');
    const said = new Map([[pairKey(a.ref, b.ref), 'different' as const]]);
    expect(decideInvoices(a, b, said)).toMatchObject({ match: 'different', decided: true });
  });
});
