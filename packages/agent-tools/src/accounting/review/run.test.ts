import { describe, expect, it } from 'vitest';
import { runAccountingReview } from './run';
import type { ReviewInvoice, ReviewMovement } from './types';
import { applyDismissals } from './types';

const TODAY = '2026-12-14';

function inv(id: string, over: Partial<ReviewInvoice> = {}): ReviewInvoice {
  return {
    id,
    sourceSystem: 'siigo',
    docNumber: `X-${id}`,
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

const gapSeries = [1, 2, 3, 8, 9].map((n) => inv(`g${n}`, { docNumber: `FV-${n}` }));
const bad = inv('bad', { total: 100, balance: 500, docNumber: 'ZZ-1' });
const noDue = inv('nd', { total: 2_000_000, balance: 2_000_000, dueOn: null, docNumber: 'ZZ-2' });
const payment: ReviewMovement = {
  id: 'm1',
  kind: 'income',
  status: 'settled',
  amount: 48_215_000,
  currency: 'COP',
  date: '2026-09-01',
  docNumber: null,
  counterpartyName: null,
  counterpartyTaxId: null,
  category: null,
  description: 'Consignación',
  duplicateOf: null,
  excludedReason: null,
};

const base = { invoices: [...gapSeries, bad, noDue], movements: [payment], today: TODAY };

describe('runAccountingReview', () => {
  it('corre todas las reglas y cuenta por regla', () => {
    const r = runAccountingReview(base);
    expect(r.byRule.consecutive_gap).toBe(1);
    expect(r.byRule.balance_inconsistent).toBe(1);
    expect(r.byRule.invoice_no_due_date).toBe(1);
    expect(r.byRule.payment_without_invoice).toBe(1);
    expect(r.dismissed).toBe(0);
    expect(r.findings.reduce((s, f) => s + 1, 0)).toBe(
      Object.values(r.byRule).reduce((a, b) => a + b, 0),
    );
  });

  it('ordena por severidad y luego por plata descendente', () => {
    const r = runAccountingReview(base);
    const rank = { alta: 0, media: 1, baja: 2 };
    for (let i = 1; i < r.findings.length; i++) {
      const a = r.findings[i - 1];
      const b = r.findings[i];
      if (!a || !b) throw new Error('hueco');
      expect(rank[a.severity]).toBeLessThanOrEqual(rank[b.severity]);
      if (a.severity === b.severity) expect(a.amount ?? 0).toBeGreaterThanOrEqual(b.amount ?? 0);
    }
    // El ingreso sin factura (alta, $ 48.215.000) va antes que el saldo corrupto (alta, $ 400).
    expect(r.findings[0]?.rule).toBe('payment_without_invoice');
    // Intl pone un espacio duro tras el «$»: se normaliza para comparar.
    expect(r.findings[0]?.title.replace(/\s/g, ' ')).toContain('$ 48.215.000');
  });

  it('las keys se mantienen iguales entre corridas y sin importar el orden de entrada', () => {
    const a = runAccountingReview(base).findings.map((f) => f.key);
    const b = runAccountingReview({
      ...base,
      invoices: [...base.invoices].reverse(),
    }).findings.map((f) => f.key);
    expect(b).toEqual(a);
    expect(new Set(a).size).toBe(a.length);
  });

  it('una silenciada no vuelve', () => {
    const first = runAccountingReview(base);
    const key = first.findings[0]?.key as string;
    const again = runAccountingReview({ ...base, dismissals: new Set([key]) });
    expect(again.dismissed).toBe(1);
    expect(again.findings.map((f) => f.key)).not.toContain(key);
    expect(again.findings).toHaveLength(first.findings.length - 1);
    const third = runAccountingReview({ ...base, dismissals: new Set([key]) });
    expect(third.findings.map((f) => f.key)).toEqual(again.findings.map((f) => f.key));
  });

  it('sin datos no hay hallazgos', () => {
    const r = runAccountingReview({ invoices: [], movements: [], today: TODAY });
    expect(r.findings).toEqual([]);
    expect(Object.values(r.byRule).every((n) => n === 0)).toBe(true);
  });
});

describe('applyDismissals', () => {
  it('sin silenciadas devuelve todo', () => {
    const f = runAccountingReview(base).findings;
    expect(applyDismissals(f, undefined)).toEqual({ kept: f, dismissed: 0 });
    expect(applyDismissals(f, new Set(['no-existe'])).dismissed).toBe(0);
  });
});
