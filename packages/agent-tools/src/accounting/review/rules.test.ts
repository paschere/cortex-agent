import { describe, expect, it } from 'vitest';
import {
  consecutiveGaps,
  invoicesWithoutDueDate,
  negativeOrOverBalance,
  partiesMissingTaxId,
  paymentsWithoutInvoice,
  sameTaxIdDifferentNames,
  staleOpenInvoices,
} from './rules';
import type { ReviewInvoice, ReviewMovement } from './types';

const TODAY = '2026-12-14';

let seq = 0;
function inv(over: Partial<ReviewInvoice> = {}): ReviewInvoice {
  seq += 1;
  return {
    id: `i${seq}`,
    sourceSystem: 'siigo',
    docNumber: `FV-${seq}`,
    clientId: null,
    taxId: '900123456',
    name: 'Acme SAS',
    currency: 'COP',
    total: 1_000_000,
    balance: 0,
    issuedOn: '2026-11-01',
    dueOn: '2026-12-01',
    annulled: false,
    ...over,
  };
}
const series = (prefix: string, nums: number[], over: Partial<ReviewInvoice> = {}) =>
  nums.map((n) => inv({ docNumber: `${prefix}${n}`, ...over }));

function mov(over: Partial<ReviewMovement> = {}): ReviewMovement {
  seq += 1;
  return {
    id: `m${seq}`,
    kind: 'income',
    status: 'settled',
    amount: 5_000_000,
    currency: 'COP',
    date: '2026-10-01',
    docNumber: null,
    counterpartyName: null,
    counterpartyTaxId: null,
    category: null,
    description: 'Consignación',
    duplicateOf: null,
    excludedReason: null,
    ...over,
  };
}

describe('consecutiveGaps', () => {
  it('reporta un rango faltante', () => {
    const f = consecutiveGaps(series('FV-2-', [101, 102, 103, 107, 108]));
    expect(f).toHaveLength(1);
    expect(f[0]?.title).toBe('Faltan FV-2-104 a FV-2-106');
    expect(f[0]?.severity).toBe('media');
  });
  it('un solo número faltante dice «Falta»', () => {
    const f = consecutiveGaps(series('FV-', [1, 2, 3, 5, 6]));
    expect(f[0]?.title).toBe('Falta FV-4');
  });
  it('una anulada en medio cuenta como presente', () => {
    const list = series('FV-', [1, 2, 4, 5, 6]);
    list.push(inv({ docNumber: 'FV-3', annulled: true }));
    expect(consecutiveGaps(list)).toHaveLength(0);
  });
  it('ignora series con menos de 5 documentos', () => {
    expect(consecutiveGaps(series('FV-', [1, 2, 10, 20]))).toHaveLength(0);
  });
  it('ignora huecos mayores a 200 (cambio de resolución) pero no uno de exactamente 200', () => {
    expect(consecutiveGaps(series('FV-', [1, 2, 3, 4, 300]))).toHaveLength(0);
    expect(consecutiveGaps(series('FV-', [1, 2, 3, 4, 205]))).toHaveLength(1);
    expect(consecutiveGaps(series('FV-', [1, 2, 3, 4, 206]))).toHaveLength(0);
  });
  it('«FV-1-68» y «FV-16-8» son series distintas', () => {
    const list = [...series('FV-1-', [66, 67, 68, 69, 70]), ...series('FV-16-', [4, 5, 6, 7, 8])];
    expect(consecutiveGaps(list)).toHaveLength(0);
  });
  it('no mezcla sistemas distintos', () => {
    const list = [
      ...series('FV-', [1, 2, 3], { sourceSystem: 'siigo' }),
      ...series('FV-', [4, 5, 6], { sourceSystem: 'alegra' }),
    ];
    expect(consecutiveGaps(list)).toHaveLength(0);
  });
  it('un salto grande es alta', () => {
    const f = consecutiveGaps(series('FV-', [1, 2, 3, 4, 30]));
    expect(f[0]?.severity).toBe('alta');
  });
  it('repetidos no inflan la serie', () => {
    expect(consecutiveGaps(series('FV-', [1, 1, 1, 1, 1, 9]))).toHaveLength(0);
  });
});

describe('partiesMissingTaxId', () => {
  it('agrupa por nombre normalizado y suma', () => {
    const f = partiesMissingTaxId([
      inv({ taxId: null, name: 'Coltrans S.A.S.', total: 1_000_000 }),
      inv({ taxId: '', name: 'COLTRANS', total: 2_000_000 }),
      inv({ taxId: '900123456', name: 'Con Nit' }),
    ]);
    expect(f).toHaveLength(1);
    expect(f[0]?.amount).toBe(3_000_000);
    expect(f[0]?.detail).toContain('2 facturas');
    expect(f[0]?.detail).toContain('$');
  });
  it('un NIT inválido (muy corto) cuenta como ausente', () => {
    expect(partiesMissingTaxId([inv({ taxId: '12' })])).toHaveLength(1);
  });
  it('ignora anuladas y sube a alta con 10 facturas', () => {
    expect(partiesMissingTaxId([inv({ taxId: null, annulled: true })])).toHaveLength(0);
    const many = Array.from({ length: 10 }, () => inv({ taxId: null }));
    expect(partiesMissingTaxId(many)[0]?.severity).toBe('alta');
  });
});

describe('sameTaxIdDifferentNames', () => {
  it('detecta un NIT con dos nombres distintos', () => {
    const f = sameTaxIdDifferentNames([
      inv({ taxId: '900123456', name: 'Acme SAS' }),
      inv({ taxId: '900.123.456', name: 'Beta Logistica' }),
    ]);
    expect(f).toHaveLength(1);
    expect(f[0]?.severity).toBe('media');
  });
  it('NIT con y sin DV es el mismo tercero', () => {
    const f = sameTaxIdDifferentNames([
      inv({ taxId: '900123456-7', name: 'Acme SAS' }),
      inv({ taxId: '900123456', name: 'Otra Empresa' }),
    ]);
    expect(f).toHaveLength(1);
    const same = sameTaxIdDifferentNames([
      inv({ taxId: '900123456-7', name: 'Acme SAS' }),
      inv({ taxId: '900123456', name: 'ACME S.A.S.' }),
    ]);
    expect(same).toHaveLength(0);
  });
  it('un nombre dentro del otro es baja', () => {
    const f = sameTaxIdDifferentNames([
      inv({ taxId: '900123456', name: 'Coltrans' }),
      inv({ taxId: '900123456', name: 'Coltrans Carga' }),
    ]);
    expect(f[0]?.severity).toBe('baja');
  });
  it('NITs distintos no se mezclan', () => {
    expect(
      sameTaxIdDifferentNames([
        inv({ taxId: '900123456', name: 'A' }),
        inv({ taxId: '800123456', name: 'B' }),
      ]),
    ).toHaveLength(0);
  });
});

describe('paymentsWithoutInvoice', () => {
  it('marca un ingreso liquidado viejo sin factura ni NIT', () => {
    const f = paymentsWithoutInvoice([mov({ date: '2026-12-01' })], TODAY);
    expect(f).toHaveLength(0); // 13 días: dentro del plazo
    const g = paymentsWithoutInvoice([mov({ date: '2026-11-20' })], TODAY);
    expect(g).toHaveLength(1);
    expect(g[0]?.severity).toBe('media');
    expect(g[0]?.title).toContain('$');
    expect(paymentsWithoutInvoice([mov({ date: '2026-09-01' })], TODAY)[0]?.severity).toBe('alta');
  });
  it('borde exacto de 15 días entra', () => {
    expect(paymentsWithoutInvoice([mov({ date: '2026-11-29' })], TODAY)).toHaveLength(1);
    expect(paymentsWithoutInvoice([mov({ date: '2026-11-30' })], TODAY)).toHaveLength(0);
  });
  it('no marca si nombra factura o trae NIT', () => {
    const list = [
      mov({ docNumber: 'FV-123' }),
      mov({ counterpartyTaxId: '900.123.456-7' }),
      mov({ docNumber: '   ' }),
    ];
    expect(paymentsWithoutInvoice(list, TODAY)).toHaveLength(1);
  });
  it('ignora duplicados, disputa, no liquidados, otras clases y otras categorías', () => {
    const list = [
      mov({ duplicateOf: 'x' }),
      mov({ excludedReason: 'disputed' }),
      mov({ status: 'expected' }),
      mov({ kind: 'expense' }),
      mov({ kind: 'transfer' }),
      mov({ category: 'otros_ingresos' }),
    ];
    expect(paymentsWithoutInvoice(list, TODAY)).toHaveLength(0);
    expect(paymentsWithoutInvoice([mov({ category: 'ventas' })], TODAY)).toHaveLength(1);
  });
});

describe('invoicesWithoutDueDate', () => {
  it('marca abiertas sin vencimiento', () => {
    const f = invoicesWithoutDueDate([
      inv({ balance: 500_000, dueOn: null }),
      inv({ balance: 500_000, dueOn: '2026-12-30' }),
      inv({ balance: 0, dueOn: null }),
      inv({ balance: 500_000, dueOn: null, annulled: true }),
    ]);
    expect(f).toHaveLength(1);
    expect(f[0]?.severity).toBe('baja');
    expect(f[0]?.detail.replace(/\s/g, ' ')).toContain('$ 500.000');
  });
});

describe('staleOpenInvoices', () => {
  it('agrupa por tercero con el total', () => {
    const f = staleOpenInvoices(
      [
        inv({ balance: 1_000_000, issuedOn: '2025-10-01' }),
        inv({ balance: 2_000_000, issuedOn: '2025-09-01' }),
        inv({ balance: 9_000_000, issuedOn: '2026-10-01' }),
      ],
      TODAY,
    );
    expect(f).toHaveLength(1);
    expect(f[0]?.amount).toBe(3_000_000);
    expect(f[0]?.severity).toBe('media');
  });
  it('borde de 360 días: exactamente 360 no entra, 361 sí', () => {
    // 2026-12-14 menos 360 días = 2025-12-19
    expect(staleOpenInvoices([inv({ balance: 1, issuedOn: '2025-12-19' })], TODAY)).toHaveLength(0);
    expect(staleOpenInvoices([inv({ balance: 1, issuedOn: '2025-12-18' })], TODAY)).toHaveLength(1);
  });
  it('más de dos años es alta; pagadas, anuladas y sin fecha no cuentan', () => {
    expect(
      staleOpenInvoices([inv({ balance: 10, issuedOn: '2024-01-01' })], TODAY)[0]?.severity,
    ).toBe('alta');
    expect(
      staleOpenInvoices(
        [
          inv({ balance: 0, issuedOn: '2024-01-01' }),
          inv({ balance: 10, issuedOn: '2024-01-01', annulled: true }),
          inv({ balance: 10, issuedOn: null }),
        ],
        TODAY,
      ),
    ).toHaveLength(0);
  });
  it('terceros y monedas distintas van aparte', () => {
    const f = staleOpenInvoices(
      [
        inv({ balance: 10, issuedOn: '2024-01-01', taxId: '900111222', name: 'A' }),
        inv({ balance: 10, issuedOn: '2024-01-01', taxId: '900333444', name: 'B' }),
        inv({
          balance: 10,
          issuedOn: '2024-01-01',
          taxId: '900111222',
          name: 'A',
          currency: 'USD',
        }),
      ],
      TODAY,
    );
    expect(f).toHaveLength(3);
  });
});

describe('negativeOrOverBalance', () => {
  it('saldo negativo o mayor que el total', () => {
    const f = negativeOrOverBalance([
      inv({ total: 1_000_000, balance: -5_000 }),
      inv({ total: 1_000_000, balance: 1_200_000 }),
      inv({ total: 1_000_000, balance: 1_000_000 }),
      inv({ total: 1_000_000, balance: 1_000_000.4 }),
      inv({ total: 1_000_000, balance: -0.3 }),
    ]);
    expect(f).toHaveLength(2);
    expect(f.every((x) => x.severity === 'alta')).toBe(true);
    expect(f[1]?.amount).toBe(200_000);
  });
  it('nota crédito con total y saldo negativos es normal; anuladas se ignoran', () => {
    expect(
      negativeOrOverBalance([
        inv({ total: -100, balance: -100 }),
        inv({ total: 100, balance: -50, annulled: true }),
      ]),
    ).toHaveLength(0);
  });
});
