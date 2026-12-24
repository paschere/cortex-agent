'use client';

import {
  cancelWhatsappLinkRequestAction,
  requestWhatsappLinkAction,
} from '@/app/(app)/bienvenida/actions';
import { Panel } from '@/components/ui/panel';
import type { MemberDay, MemberStep } from '@/lib/first-run/member-day';
import { clsx } from 'clsx';
import { ArrowRight, Check, Clock, MessageCircle, PencilLine, Sun } from 'lucide-react';
import Link from 'next/link';
import { useState, useTransition } from 'react';

/**
 * EL PRIMER DÍA, PINTADO. Los pasos y su estado llegan hechos
 * (`lib/first-run/member-day.ts`); aquí sólo están los botones. Lo único que se
 * escribe es la solicitud de vínculo, que no da acceso: la aprueba un
 * administrador.
 */

const BTN =
  'inline-flex items-center gap-1.5 rounded-pill border border-border-strong bg-surface px-3.5 py-1.5 text-xs font-bold text-ink transition-colors hover:bg-surface-2 disabled:opacity-50';
const BTN_PRIMARY =
  'inline-flex items-center gap-1.5 rounded-pill bg-primary px-3.5 py-1.5 text-xs font-bold text-white transition-colors hover:bg-primary-strong disabled:opacity-50';

const ICON = { whatsapp: MessageCircle, registro: PencilLine, dia: Sun } as const;

function show(e164: string): string {
  return `+${e164}`;
}

function WhatsappAction({
  step,
  companyPhone,
  requestedPhone,
}: {
  step: MemberStep;
  companyPhone: string | null;
  requestedPhone: string | null;
}) {
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();

  if (step.status === 'done')
    return companyPhone ? (
      <a
        href={`https://wa.me/${companyPhone}?text=${encodeURIComponent('mi día')}`}
        target="_blank"
        rel="noreferrer"
        className={BTN_PRIMARY}
      >
        Escribirle a Cortex <ArrowRight className="h-3.5 w-3.5" aria-hidden />
      </a>
    ) : null;

  if (step.status === 'waiting' && requestedPhone && !editing)
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
        <span>
          Pediste vincular <strong className="tabular text-ink">{show(requestedPhone)}</strong>.
        </span>
        <button
          type="button"
          className="font-semibold text-primary"
          onClick={() => setEditing(true)}
        >
          Cambiar
        </button>
        <button
          type="button"
          className="font-semibold text-ink-muted hover:text-rose"
          disabled={pending}
          onClick={() => start(async () => void (await cancelWhatsappLinkRequestAction()))}
        >
          Quitar
        </button>
      </div>
    );

  return (
    <form
      className="flex w-full flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const r = await requestWhatsappLinkAction({ phone });
          if (!r.ok) setError(r.error);
          else setEditing(false);
        });
      }}
    >
      <label htmlFor="member-phone" className="sr-only">
        Tu número de WhatsApp
      </label>
      <input
        id="member-phone"
        inputMode="tel"
        autoComplete="tel"
        placeholder="+57 300 111 2233"
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        className="tabular h-8 w-48 rounded-pill border border-border-strong bg-surface px-3 text-xs text-ink outline-none focus:border-primary"
      />
      <button type="submit" className={BTN_PRIMARY} disabled={pending || phone.trim().length < 7}>
        Pedir que lo vinculen
      </button>
      {error ? <span className="w-full text-xs text-rose">{error}</span> : null}
    </form>
  );
}

export function MemberFirstDay({
  day,
  companyPhone,
  requestedPhone,
  chatHref,
  myDayHref,
}: {
  day: MemberDay;
  companyPhone: string | null;
  requestedPhone: string | null;
  /** El chat con el ejemplo de registro ya escrito. */
  chatHref: string;
  myDayHref: string;
}) {
  return (
    <Panel className="mb-5 p-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 pb-1 pt-4">
        <h2 className="text-base font-bold text-ink">Tu primer día con Cortex</h2>
        <p className="text-xs font-semibold text-ink-muted">{day.headline}</p>
      </div>
      <div className="mx-4 mt-2 h-1.5 overflow-hidden rounded-pill bg-surface-2">
        <div
          className="h-full rounded-pill bg-primary transition-[width] duration-500"
          style={{ width: `${Math.max(4, (day.doneCount / day.total) * 100)}%` }}
        />
      </div>
      <ol className="mt-2 divide-y divide-border">
        {day.steps.map((step, i) => {
          const Icon = ICON[step.id];
          return (
            <li key={step.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 py-4">
              <span
                className={clsx(
                  'grid h-9 w-9 shrink-0 place-items-center rounded-sm',
                  step.status === 'done'
                    ? 'bg-emerald-soft text-emerald'
                    : step.status === 'waiting'
                      ? 'bg-amber-soft text-amber'
                      : 'bg-primary-soft text-primary',
                )}
              >
                {step.status === 'done' ? (
                  <Check className="h-4 w-4" aria-hidden strokeWidth={3} />
                ) : step.status === 'waiting' ? (
                  <Clock className="h-4 w-4" aria-hidden />
                ) : (
                  <Icon className="h-4 w-4" aria-hidden />
                )}
              </span>
              <div className="min-w-0 flex-1 space-y-2">
                <div>
                  <p className="text-sm font-semibold text-ink">
                    <span className="tabular mr-1.5 text-ink-faint">{i + 1}.</span>
                    {step.title}
                    {step.status === 'done' ? <span className="sr-only"> (hecho)</span> : null}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">{step.text}</p>
                </div>
                {step.id === 'whatsapp' ? (
                  <WhatsappAction
                    step={step}
                    companyPhone={companyPhone}
                    requestedPhone={requestedPhone}
                  />
                ) : null}
                {step.id === 'registro' && step.status !== 'done' ? (
                  <div className="space-y-2">
                    <p className="rounded-sm border-l-4 border-primary bg-primary-soft px-3 py-2 text-xs text-ink">
                      «{step.example}»
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={chatHref} className={BTN_PRIMARY}>
                        Hacerlo en el chat <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                      </Link>
                      {companyPhone ? (
                        <span className="text-xs text-ink-muted">
                          o por WhatsApp, empezando con{' '}
                          <strong className="text-ink">registrar</strong>.
                        </span>
                      ) : null}
                    </div>
                  </div>
                ) : null}
                {step.id === 'dia' && step.status !== 'done' ? (
                  <Link href={myDayHref} className={BTN}>
                    Ver mi día <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                  </Link>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}
