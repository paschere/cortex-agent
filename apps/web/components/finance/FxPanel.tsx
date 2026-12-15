'use client';

import { formatDay, formatMoney, fullMoney } from '@/lib/finance/dashboard-shape';
import type { ForecastFx } from '@cortex/agent-tools/src/ledger/types';
import { Coins } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ActionNote, fieldClass, pillLink, pillPrimary } from './pieces';
import type { FinanceActions } from './types';

/**
 * LO QUE VIENE DE OTRA MONEDA. La caja proyectada convierte a pesos las
 * cuentas y los cobros o pagos abiertos en otra moneda: aquí se dice cuánto de
 * la caja es eso y a qué tasa (la TRM oficial o la que fijó la empresa). Una
 * moneda sin tasa no cuenta, y se avisa. Quien administra o es dueño fija la
 * tasa; vacía, vuelve la TRM oficial para el dólar.
 */
export function FxPanel({
  fx,
  currencies,
  manual,
  currency,
  startingCash,
  save,
}: {
  fx: ForecastFx[];
  /** Otras monedas que aparecen en cuentas o movimientos abiertos. */
  currencies: string[];
  /** Tasas fijadas por la empresa. */
  manual: Record<string, number>;
  currency: string;
  startingCash: number;
  save?: FinanceActions['saveFxRates'];
}) {
  const router = useRouter();
  const all = [...new Set([...currencies, ...fx.map((f) => f.currency)])].sort();
  const converted = new Set(fx.map((f) => f.currency));
  const missing = all.filter((c) => !converted.has(c));
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      all.map((c) => [c, manual[c] != null ? String(manual[c]).replace('.', ',') : '']),
    ),
  );
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  if (all.length === 0) return null;
  const fromOther = fx.reduce((s, f) => s + f.balanceConverted, 0);

  return (
    <div className="rounded-sm border border-border bg-surface-2 px-4 py-3" id="otras-monedas">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-ink">
        <Coins className="h-3.5 w-3.5 text-primary" aria-hidden />
        Otras monedas
      </p>
      {fx.length > 0 && (
        <ul className="mt-2 space-y-1 text-xs text-ink-muted">
          {fx.map((f) => (
            <li key={f.currency}>
              {f.accounts > 0 ? (
                <>
                  <span className="tabular font-mono font-semibold text-ink">
                    {fullMoney(f.balanceOriginal, f.currency)}
                  </span>{' '}
                  ={' '}
                  <span className="tabular font-mono font-semibold text-ink">
                    {formatMoney(f.balanceConverted, currency)}
                  </span>{' '}
                  de la caja inicial
                  {startingCash > 0
                    ? ` (${Math.round((f.balanceConverted / startingCash) * 100)} %)`
                    : ''}
                  {f.movements + f.flows > 0
                    ? `, y ${f.movements + f.flows} ${f.movements + f.flows === 1 ? 'cobro, pago o gasto fijo' : 'cobros, pagos o gastos fijos'} en ${f.currency}`
                    : ''}
                </>
              ) : (
                <>
                  {f.movements + f.flows}{' '}
                  {f.movements + f.flows === 1 ? 'movimiento' : 'movimientos'} en {f.currency}{' '}
                  convertidos
                </>
              )}
              , a <span className="tabular font-mono">{formatMoney(f.rate, currency)}</span> por{' '}
              {f.currency} (
              {f.source === 'trm'
                ? `TRM oficial${f.asOf ? ` del ${formatDay(f.asOf)}` : ''}`
                : 'tasa fijada por la empresa'}
              ).
            </li>
          ))}
          {fromOther > 0 && startingCash > 0 && (
            <li className="text-micro text-ink-faint">
              Si la tasa cambia, esa parte de la caja cambia con ella.
            </li>
          )}
        </ul>
      )}
      {missing.length > 0 && (
        <p className="mt-2 text-xs font-medium text-amber">
          {missing.join(', ')}: hay saldos o cobros que no cuentan en la caja porque no hay tasa.
          {save ? ' Fíjala aquí abajo.' : ' Pídele a quien administra que la fije.'}
        </p>
      )}
      {save && (
        <details className="mt-2 text-xs" open={missing.length > 0}>
          <summary className="cursor-pointer select-none font-semibold text-primary hover:underline">
            Fijar la tasa
          </summary>
          <form
            className="mt-2 flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              start(async () => {
                const r = await save({ rates: values });
                setNote(r.ok ? { ok: true, text: r.note } : { ok: false, text: r.error });
                if (r.ok) router.refresh();
              });
            }}
          >
            {all.map((c) => (
              <label key={c} className="block">
                <span className="field-label text-ink-faint">
                  {formatMoney(1, c)} vale en {currency}
                </span>
                <input
                  className={`${fieldClass} tabular mt-1 w-36 font-mono`}
                  value={values[c] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [c]: e.target.value }))}
                  placeholder={c === 'USD' ? 'TRM oficial' : '4.000'}
                  inputMode="decimal"
                />
              </label>
            ))}
            <button type="submit" className={pillPrimary} disabled={pending}>
              {pending ? 'Guardando…' : 'Guardar tasa'}
            </button>
            <button
              type="button"
              className={pillLink}
              disabled={pending}
              onClick={() => setValues(Object.fromEntries(all.map((c) => [c, ''])))}
            >
              Usar la TRM
            </button>
          </form>
          <ActionNote note={note} />
        </details>
      )}
    </div>
  );
}
