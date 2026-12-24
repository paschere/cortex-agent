import { Panel } from '@/components/ui/panel';
import { MessageCircle, Sun } from 'lucide-react';
import Link from 'next/link';

/**
 * «MI DÍA» EN LA WEB (0261): lo mismo que llega a las 7:00 y lo que contesta
 * WhatsApp a «mi día», arriba de «Mi semana». Las frases llegan escritas
 * (briefing/my-day.ts); aquí sólo se ponen en su sitio.
 */
export function MyDayCard({
  title,
  lines,
  functionLabel,
  chatHref,
}: {
  title: string;
  lines: string[];
  /** La función de la persona, si tiene («Comercial»); null = resumen general. */
  functionLabel: string | null;
  chatHref: string;
}) {
  return (
    <Panel className="mt-6 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2 text-sm font-bold text-ink">
          <Sun className="h-4 w-4 text-amber" aria-hidden />
          {title}
        </div>
        {functionLabel ? (
          <span className="rounded-pill border border-border bg-surface-2 px-2 py-0.5 text-micro font-semibold text-ink-muted">
            {functionLabel}
          </span>
        ) : null}
      </div>
      {lines.length ? (
        <ul className="mt-3 space-y-1.5 text-sm leading-relaxed text-ink">
          {lines.map((line) => (
            <li key={line} className="flex gap-2">
              <span aria-hidden className="text-ink-faint">
                •
              </span>
              <span>{line}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-sm text-ink-muted">
          No tienes nada atrasado ni pendiente de aprobar hoy.
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-3 text-xs text-ink-muted">
        <span className="inline-flex items-center gap-1.5">
          <MessageCircle className="h-3.5 w-3.5 text-ink-faint" aria-hidden />
          Desde el teléfono: escríbele <strong className="text-ink">mi día</strong> o{' '}
          <strong className="text-ink">pendientes</strong> a Cortex por WhatsApp.
        </span>
        <Link href={chatHref} className="font-semibold text-primary hover:text-primary-strong">
          Ordenar mi día con Cortex
        </Link>
      </div>
    </Panel>
  );
}
