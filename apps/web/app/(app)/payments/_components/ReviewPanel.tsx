'use client';

import { Button } from '@/components/ui/button';
import { chipClass } from '@/lib/status-chip';
import clsx from 'clsx';
import { Check, Loader2, MessageSquare } from 'lucide-react';
import Link from 'next/link';
import { useState, useTransition } from 'react';
import { dismissReviewFinding } from '../review-actions';
import type { ReviewFindingView } from './review-view';
import type { ActionResult } from './types';

const SEVERITY: Record<
  ReviewFindingView['severity'],
  { label: string; tone: 'rose' | 'amber' | 'primary' }
> = {
  alta: { label: 'Grave', tone: 'rose' },
  media: { label: 'Revisar', tone: 'amber' },
  baja: { label: 'Menor', tone: 'primary' },
};

/**
 * El revisor contable (0251): lo que las reglas encontraron hoy en lo
 * sincronizado, de lo más grave a lo menos, con qué hacer. «No es problema»
 * lo silencia para siempre; nada aquí cambia un dato contable.
 */
export function ReviewPanel({
  items,
  total,
  dismissed,
  partial,
  canDecide,
  dismiss = dismissReviewFinding,
}: {
  items: ReviewFindingView[];
  total: number;
  dismissed: number;
  partial: boolean;
  canDecide: boolean;
  /** Sólo el escaparate la reemplaza. */
  dismiss?: (input: { key: string }) => Promise<ActionResult>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function run(key: string) {
    setBusy(key);
    setError(null);
    setNote(null);
    startTransition(async () => {
      const result = await dismiss({ key });
      setBusy(null);
      if (!result.ok) setError(result.error ?? 'No se pudo.');
      else if (result.note) setNote(result.note);
    });
  }

  return (
    <div className="space-y-3">
      <p className="max-w-2xl px-2 text-sm text-ink-muted">
        Cortex revisa lo que llega del programa contable y del banco y señala lo que una persona
        debería mirar. No corrige nada solo. Si algo no es un problema, márcalo y no vuelve a salir.
        {dismissed > 0
          ? ` (${dismissed} ya ${dismissed === 1 ? 'está marcado' : 'están marcados'} así.)`
          : ''}
      </p>
      {partial ? (
        <p className="mx-2 rounded-sm bg-amber-soft px-3 py-2 text-xs text-amber">
          Hay más datos de los que se alcanzan a revisar de una vez: esta revisión es parcial.
        </p>
      ) : null}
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
          <p className="text-base font-semibold text-ink">Nada que revisar</p>
          <p className="mt-1 text-sm text-ink-muted">
            Los consecutivos, los terceros y los saldos de lo sincronizado están en orden.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {items.map((f) => (
            <li key={f.key} className="rounded-card border border-border bg-surface-2 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className={chipClass(SEVERITY[f.severity].tone)}>
                  {SEVERITY[f.severity].label}
                </span>
                <span className="text-sm font-bold text-ink">{f.title}</span>
                {f.amount ? (
                  <span className="tabular ml-auto text-sm font-bold text-ink">{f.amount}</span>
                ) : null}
              </div>
              <p className="mt-1 text-sm text-ink-muted">{f.detail}</p>
              <p className="mt-2 text-sm text-ink">
                <span className="font-semibold">Qué hacer: </span>
                {f.suggestion}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {f.fixHref ? (
                  <Link
                    href={f.fixHref}
                    className="inline-flex items-center gap-2 rounded-sm bg-primary px-3 py-2 text-sm font-semibold text-white hover:bg-primary-strong"
                  >
                    <MessageSquare className="h-4 w-4" aria-hidden />
                    Verlo con Cortex
                  </Link>
                ) : null}
                {canDecide ? (
                  <Button variant="outline" disabled={busy !== null} onClick={() => run(f.key)}>
                    {busy === f.key ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                    ) : (
                      <Check className="h-4 w-4" aria-hidden />
                    )}
                    No es problema
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {total > items.length ? (
        <p className="px-2 text-xs text-ink-faint">
          Se muestran los {items.length} más importantes de {total}. Pídele a Cortex «revisa la
          contabilidad» para verlos todos.
        </p>
      ) : null}
    </div>
  );
}
