'use client';

import type { SalesActionResult } from '@/lib/sales/types';
import { chipClass } from '@/lib/status-chip';
import { Loader2, Send } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

/**
 * «POR HACER SEGUIMIENTO»: cotizaciones enviadas que nadie ha contestado o que
 * están por vencer (la cuenta la hace followups.ts en el servidor). Reenviar
 * vuelve a mandar el mismo enlace por correo con la misma herramienta del chat;
 * el diálogo de confirmación del navegador es la aprobación.
 */

export interface QuoteFollowupView {
  id: string;
  number: string;
  clientName: string;
  email: string | null;
  total: string;
  sentence: string;
  reason: 'quiet' | 'expiring' | 'expired';
}

const REASON_LABEL = {
  expiring: 'Por vencer',
  quiet: 'Sin respuesta',
  expired: 'Venció',
} as const;

const REASON_TONE = { expiring: 'amber', quiet: 'neutral', expired: 'rose' } as const;

export function QuoteFollowups({
  items,
  onResend,
}: {
  items: QuoteFollowupView[];
  onResend: (id: string) => Promise<SalesActionResult>;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  if (items.length === 0) return null;

  function resend(item: QuoteFollowupView) {
    if (!window.confirm(`¿Reenviar ${item.number} a ${item.email}? Sale por tu correo.`)) return;
    setBusy(item.id);
    setFeedback(null);
    start(async () => {
      const r = await onResend(item.id);
      setFeedback({
        ok: r.ok,
        text: r.ok ? (r.note ?? 'Reenviada.') : (r.error ?? 'No se pudo reenviar.'),
      });
      setBusy(null);
      if (r.ok) router.refresh();
    });
  }

  return (
    <section
      aria-label="Por hacer seguimiento"
      className="rounded-md border border-border bg-surface p-4"
    >
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink">Por hacer seguimiento</h2>
        <span className="text-xs text-ink-muted">
          {items.length} cotización{items.length === 1 ? '' : 'es'}
        </span>
      </div>
      <ul className="divide-y divide-border">
        {items.map((it) => (
          <li key={it.id} className="flex flex-wrap items-center gap-3 py-2.5">
            <span className={chipClass(REASON_TONE[it.reason])}>{REASON_LABEL[it.reason]}</span>
            <div className="min-w-0 flex-1">
              <Link
                href={`/ventas/${it.id}`}
                className="text-sm font-semibold text-ink hover:text-primary"
              >
                {it.number} · {it.clientName}
              </Link>
              <p className="text-xs text-ink-muted">
                {it.total} · {it.sentence}
              </p>
            </div>
            <button
              type="button"
              disabled={pending || !it.email}
              title={it.email ? undefined : 'La cotización no tiene correo del cliente'}
              onClick={() => resend(it)}
              className="inline-flex items-center gap-1.5 rounded-sm border border-border px-2.5 py-1.5 text-xs font-semibold text-ink hover:bg-surface-muted disabled:opacity-50"
            >
              {busy === it.id ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Send className="h-3.5 w-3.5" aria-hidden />
              )}
              Reenviar
            </button>
          </li>
        ))}
      </ul>
      {feedback && (
        <p
          role={feedback.ok ? 'status' : 'alert'}
          className={`mt-3 rounded-sm px-3 py-2 text-sm ${feedback.ok ? 'bg-emerald-soft text-emerald' : 'bg-rose-soft text-rose'}`}
        >
          {feedback.text}
        </p>
      )}
    </section>
  );
}
