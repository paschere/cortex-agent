import { describe, expect, it } from 'vitest';
import { dedupeAccountingInvoices } from '../payments/store';
import { type SourceRecord, findInvoiceCandidates, isRepeat } from './candidates';
import { pairKey } from './identity';

const rec = (over: Partial<SourceRecord> & { id: string; table?: string }): SourceRecord => ({
  ref: { table: over.table ?? 'accounting_invoices', id: over.id },
  system: 'siigo',
  origin: 'Siigo',
  docNumber: 'FV-1001',
  party: { taxId: '900123456' },
  partyName: 'Coltrans SAS',
  currency: 'COP',
  total: 1_000_000,
  date: '2026-11-03',
  ...over,
});

const doc = (over: Partial<SourceRecord> & { id: string }): SourceRecord =>
  rec({ table: 'document_extractions', system: 'documento', origin: 'Documento leído', ...over });

describe('findInvoiceCandidates', () => {
  it('lo que la regla resuelve con certeza no va a la cola', () => {
    expect(findInvoiceCandidates([rec({ id: '1' }), doc({ id: '2' })])).toEqual([]);
    expect(
      findInvoiceCandidates([rec({ id: '1' }), doc({ id: '2', party: { taxId: '800999111' } })]),
    ).toEqual([]);
  });

  it('unidas por número sin NIT: cuentan una vez y quedan a la vista', () => {
    const out = findInvoiceCandidates([rec({ id: '1' }), doc({ id: '2', party: {} })]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ reason: 'numero_sin_tercero', autoMerged: true });
    expect(out[0]?.left.origin).toBe('Siigo');
    expect(out[0]?.right.origin).toBe('Documento leído');
  });

  it('números que se confunden con valor distinto: cuentan las dos', () => {
    const out = findInvoiceCandidates([
      rec({ id: '1', docNumber: 'FV-1-68' }),
      doc({ id: '2', docNumber: 'FV-16-8', total: 2_500_000 }),
    ]);
    expect(out[0]).toMatchObject({ reason: 'numero_parecido', autoMerged: false });
  });

  it('dos facturas del mismo programa nunca son candidatas', () => {
    expect(
      findInvoiceCandidates([
        rec({ id: '1', docNumber: 'FV-1-68' }),
        rec({ id: '2', docNumber: 'FV-16-8' }),
      ]),
    ).toEqual([]);
  });

  it('lo que una persona ya decidió no vuelve', () => {
    const a = rec({ id: '1' });
    const b = doc({ id: '2', party: {} });
    const said = new Map([[pairKey(a.ref, b.ref), 'different' as const]]);
    expect(findInvoiceCandidates([a, b], said)).toEqual([]);
  });
});

describe('isRepeat', () => {
  it('en el mismo programa sólo repite el número exacto', () => {
    const a = rec({ id: '1', docNumber: 'FV-1-68' });
    expect(isRepeat(a, rec({ id: '2', docNumber: 'FV-16-8' }))).toBe(false);
    expect(isRepeat(a, rec({ id: '3', docNumber: 'fv 1 68' }))).toBe(true);
  });
});

describe('la cartera lee la regla y las decisiones', () => {
  const siigo = {
    id: 'a1',
    source_system: 'siigo',
    doc_number: 'FV-1001',
    client_id: null,
    client_nit: '900123456',
    currency: 'COP',
    total: 1_000_000,
  };
  const confirmed = {
    key: 'FV1001',
    clientId: null,
    nit: null,
    id: 'd1',
    docNumber: 'FV-1001',
    total: 1_000_000,
    currency: 'COP',
  };

  it('la del documento confirmado cuenta, la del programa no', () => {
    expect(dedupeAccountingInvoices([siigo], [confirmed])).toEqual([]);
  });

  it('si una persona dijo que son distintas, cuentan las dos', () => {
    const said = new Map([
      [
        pairKey(
          { table: 'accounting_invoices', id: 'a1' },
          { table: 'document_extractions', id: 'd1' },
        ),
        'different' as const,
      ],
    ]);
    expect(dedupeAccountingInvoices([siigo], [confirmed], said)).toEqual([siigo]);
  });

  it('ya no confunde FV-1-68 con FV-16-8 de otro valor', () => {
    const other = { ...confirmed, key: 'FV168', docNumber: 'FV-16-8', nit: '900123456', total: 9 };
    expect(dedupeAccountingInvoices([{ ...siigo, doc_number: 'FV-1-68' }], [other])).toHaveLength(
      1,
    );
  });

  it('la misma factura en dos programas cuenta una vez', () => {
    const alegra = { ...siigo, id: 'a2', source_system: 'alegra', doc_number: 'fv 1001' };
    expect(dedupeAccountingInvoices([siigo, alegra], [])).toHaveLength(1);
  });

  it('sin los campos nuevos sigue funcionando como antes', () => {
    const legacy = { key: 'FV1001', clientId: null, nit: null };
    const row = { source_system: 'siigo', doc_number: 'FV-1001', client_id: null, currency: 'COP' };
    expect(dedupeAccountingInvoices([row], [legacy])).toEqual([]);
  });
});

describe('facturas de proveedor y notas crédito', () => {
  const payable = (over: Partial<SourceRecord> & { id: string }): SourceRecord =>
    rec({ table: 'payable_invoices', system: 'correo:', origin: 'Por pagar · Correo', ...over });

  it('la misma factura de proveedor por correo y por el programa, sin NIT en una, queda en la cola', () => {
    const out = findInvoiceCandidates([
      payable({ id: 'p1', docNumber: 'FE-3300' }),
      payable({ id: 'p2', docNumber: 'FE-3300', system: 'contable:siigo', party: {}, origin: 'Por pagar · Programa contable' }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ domain: 'invoice', reason: 'numero_sin_tercero' });
    expect(out[0]?.left.origin).toContain('Por pagar');
  });

  it('dos facturas de proveedor por la misma vía no se comparan', () => {
    expect(
      findInvoiceCandidates([
        payable({ id: 'p1', docNumber: 'FE-1-68' }),
        payable({ id: 'p2', docNumber: 'FE-16-8' }),
      ]),
    ).toEqual([]);
  });

  it('una nota crédito del programa y la misma leída de un documento con otro valor: a la cola', () => {
    const nc = (over: Partial<SourceRecord> & { id: string; table?: string }) =>
      rec({ table: 'tracker_rows', origin: 'Nota crédito · Siigo', docNumber: 'NC-1-68', ...over });
    const out = findInvoiceCandidates([
      nc({ id: 'n1' }),
      nc({ id: 'n2', table: 'document_extractions', system: 'documento', origin: 'Nota crédito · Documento leído', docNumber: 'NC-16-8', total: 900_000 }),
    ]);
    expect(out[0]).toMatchObject({ reason: 'numero_parecido', autoMerged: false });
  });
});
