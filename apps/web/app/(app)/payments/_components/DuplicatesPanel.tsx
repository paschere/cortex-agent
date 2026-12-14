'use client';

import { Button } from '@/components/ui/button';
import { chipClass } from '@/lib/status-chip';
import clsx from 'clsx';
import { Equal, Loader2, RefreshCw, Split } from 'lucide-react';
import { useState, useTransition } from 'react';
import { decideDuplicate, rescanDuplicates } from '../duplicate-actions';
import type { DuplicateSideView, DuplicateView } from './duplicates-view';
import type { ActionResult } from './types';

/**
 * La cola de posibles duplicados (0249): pares de registros de fuentes
 * distintas que se parecen demasiado. Cada par dice de dónde viene cada lado,
 * por qué se parecen y QUÉ PASA HOY con ellos (cuentan una vez o las dos), y se
 * resuelve con un clic. Nada se borra: los dos registros siguen guardados.
 */
export function DuplicatesPanel({
  items,
  canDecide,
  actions = { decide: decideDuplicate, rescan: rescanDuplicates },
}: {
  items: DuplicateView[];
  canDecide: boolean;
  /** Sólo el escaparate las reemplaza; el producto usa las acciones de servidor. */
  actions?: {
    decide: (input: { id: string; decision: 'same' | 'different' }) => Promise<ActionResult>;
    rescan: () => Promise<ActionResult>;
  };
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function run(key: string, fn: () => Promise<ActionResult>) {
    setBusy(key);
    setError(null);
    setNote(null);
    startTransition(async () => {
      const result = await fn();
      setBusy(null);
      if (!result.ok) setError(result.error ?? 'No se pudo.');
      else if (result.note) setNote(result.note);
    });
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-2">
        <p className="max-w-2xl text-sm text-ink-muted">
          Cuando la misma factura o el mismo pago llegan por dos fuentes, Cortex los cuenta una sola
          vez. Aquí están los que no pudo confirmar solo. Decide tú; los dos registros siguen
          guardados.
        </p>
        <Button
          variant="outline"
          disabled={busy !== null}
          onClick={() => run('scan', actions.rescan)}
        >
          {busy === 'scan' ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <RefreshCw className="h-4 w-4" aria-hidden />
          )}
          Buscar de nuevo
        </Button>
      </div>

      {error || note ? (
        <output
          className={clsx(
            'mx-2 block rounded-sm px-3 py-2 text-xs',
            error ? 'bg-rose-soft text-rose' : 'bg-emerald-soft text-emerald',
          )}
        >
          {error ?? note}
        </output>
      ) : null}

      {items.length === 0 ? (
        <div className="px-5 py-8 text-center">
          <p className="text-base font-semibold text-ink">Nada por revisar</p>
          <p className="mt-1 text-sm text-ink-muted">
            Ninguna factura ni movimiento se parece a otro de una fuente distinta sin que Cortex
            sepa si es el mismo.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {items.map((d) => (
            <li key={d.id} className="rounded-card border border-border bg-surface-2 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-ink">{d.what}</span>
                <span className={chipClass(d.autoMerged ? 'primary' : 'amber')}>
                  {d.autoMerged ? 'Hoy cuentan una sola vez' : 'Hoy cuentan las dos'}
                </span>
                {d.amountsDiffer ? <span className={chipClass('rose')}>Valen distinto</span> : null}
              </div>
              <p className="mt-1 text-sm text-ink-muted">{d.reason}</p>

              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <Side side={d.left} />
                <Side side={d.right} />
              </div>

              {canDecide ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    disabled={busy !== null}
                    onClick={() =>
                      run(`${d.id}-same`, () => actions.decide({ id: d.id, decision: 'same' }))
                    }
                  >
                    {busy === `${d.id}-same` ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    ) : (
                      <Equal className="h-4 w-4" aria-hidden />
                    )}
                    Es la misma: contar una vez
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() =>
                      run(`${d.id}-diff`, () => actions.decide({ id: d.id, decision: 'different' }))
                    }
                  >
                    {busy === `${d.id}-diff` ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    ) : (
                      <Split className="h-4 w-4" aria-hidden />
                    )}
                    Son dos: contar las dos
                  </Button>
                </div>
              ) : (
                <p className="mt-3 text-xs text-ink-faint">
                  Quien administra la empresa decide sobre estos pares.
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Side({ side }: { side: DuplicateSideView }) {
  return (
    <div className="rounded-sm border border-border bg-surface px-3 py-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wide text-ink-faint">
          {side.origin}
        </span>
        <span className="text-xs text-ink-muted">{side.date}</span>
      </div>
      <div className="mt-1 flex items-baseline justify-between gap-3">
        <span className="tabular text-sm font-semibold text-ink">
          {side.number ?? 'Sin número'}
        </span>
        <span className="tabular text-sm font-bold text-ink">{side.amount ?? '—'}</span>
      </div>
      <p className="mt-0.5 truncate text-xs text-ink-muted">
        {side.party ?? 'Sin tercero'}
        {side.taxId ? ` · NIT ${side.taxId}` : ' · sin NIT'}
      </p>
    </div>
  );
}
