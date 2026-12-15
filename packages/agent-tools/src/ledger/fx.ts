/**
 * MULTI-MONEDA EN LA CAJA.
 *
 * Una empresa con una cuenta en dólares no puede ver su caja a medias. Aquí se
 * llevan a la moneda de la proyección las cuentas, los movimientos abiertos y
 * los gastos que se repiten de otra moneda, con una tasa por moneda (la TRM
 * oficial para el dólar o la que fijó la empresa). Lo que no tiene tasa se
 * deja como estaba y el motor lo sigue dejando por fuera, diciéndolo.
 *
 * Puro: no lee la base ni el reloj.
 */

import type {
  CashAccount,
  ForecastFx,
  ForecastInput,
  FxRate,
  LedgerMovement,
  RecurringFlow,
} from './types';

export function normCurrency(c: string | null | undefined): string {
  return (c ?? '').trim().toUpperCase();
}

/** Tasas válidas (> 0, finitas), con la moneda en mayúsculas y sin la propia. */
export function cleanFxRates(
  rates: Record<string, FxRate> | undefined,
  base: string,
): Record<string, FxRate> {
  const out: Record<string, FxRate> = {};
  for (const [k, v] of Object.entries(rates ?? {})) {
    const c = normCurrency(k);
    if (!/^[A-Z]{3}$/.test(c) || c === normCurrency(base)) continue;
    if (!v || !Number.isFinite(v.rate) || !(v.rate > 0)) continue;
    out[c] = { rate: v.rate, source: v.source, asOf: v.asOf ?? null };
  }
  return out;
}

export interface FxApplied {
  accounts: CashAccount[];
  movements: LedgerMovement[];
  recurring: RecurringFlow[];
  fx: ForecastFx[];
  /** Cuentas de otra moneda que SÍ se convirtieron (por id). */
  convertedAccountIds: Set<string>;
}

export function applyFx(input: ForecastInput, base: string): FxApplied {
  const rates = cleanFxRates(input.fxRates, base);
  const fx = new Map<string, ForecastFx>();
  const entry = (c: string): ForecastFx => {
    let e = fx.get(c);
    if (!e) {
      const r = rates[c] as FxRate;
      e = {
        currency: c,
        rate: r.rate,
        source: r.source,
        asOf: r.asOf ?? null,
        accounts: 0,
        balanceOriginal: 0,
        balanceConverted: 0,
        movements: 0,
        flows: 0,
      };
      fx.set(c, e);
    }
    return e;
  };
  const convertedAccountIds = new Set<string>();

  const accounts = (input.accounts ?? []).map((a) => {
    const c = normCurrency(a.currency);
    if (c === base || !rates[c]) return a;
    const e = entry(c);
    const converted = Math.round(a.balance * e.rate);
    e.accounts++;
    e.balanceOriginal += a.balance;
    e.balanceConverted += converted;
    convertedAccountIds.add(a.id);
    return { ...a, currency: base, balance: converted };
  });

  const movements = (input.movements ?? []).map((m) => {
    const c = normCurrency(m.currency);
    if (c === base || !rates[c]) return m;
    const e = entry(c);
    if (m.status === 'expected' && m.kind !== 'transfer') e.movements++;
    return {
      ...m,
      currency: base,
      amount: Math.round(m.amount * e.rate),
      outstanding: m.outstanding == null ? m.outstanding : Math.round(m.outstanding * e.rate),
    };
  });

  const recurring = (input.recurring ?? []).map((f) => {
    const c = normCurrency(f.currency);
    if (c === base || !rates[c]) return f;
    const e = entry(c);
    e.flows++;
    return { ...f, currency: base, amount: Math.round(f.amount * e.rate) };
  });

  return {
    accounts,
    movements,
    recurring,
    fx: [...fx.values()].sort((a, b) => (a.currency < b.currency ? -1 : 1)),
    convertedAccountIds,
  };
}
