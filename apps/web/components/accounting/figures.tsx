import { clsx } from 'clsx';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Figure, moneyParts } from './Figure';

/**
 * Las piezas que comparten Cartera, Por pagar y Estados en el estilo «minimal»:
 * la fila de cifras (una manda, en tinta, el doble de ancha) y las pestañas en
 * píldora. Sin estado y sin dependencias del servidor: sirven en cualquier
 * pantalla, del navegador o no.
 */

export type FigureTone = 'rose' | 'amber' | 'emerald';

/** Fila de cifras: la que manda ocupa dos columnas. Entran escalonadas. */
export function FigureRow({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-label={label}
      className={clsx('stagger-rise grid grid-cols-2 gap-3 xl:grid-cols-5', className)}
    >
      {children}
    </section>
  );
}

const DOT: Record<FigureTone, string> = {
  rose: 'bg-rose',
  amber: 'bg-amber',
  emerald: 'bg-emerald',
};
const DOT_ON_INK: Record<FigureTone, string> = {
  rose: 'bg-rose-400',
  amber: 'bg-amber-400',
  emerald: 'bg-emerald-400',
};

export function FigureCard({
  label,
  value,
  count,
  caption,
  foot,
  tone,
  hero,
  help,
  muted,
  children,
  className,
}: {
  label: string;
  value: ReactNode;
  /** La cifra como número: sube desde cero al entrar. `value` queda de respaldo. */
  count?: { value: number; format: (n: number) => string };
  caption?: ReactNode;
  /** Renglón de abajo: la comparación con el período anterior. */
  foot?: ReactNode;
  /** El color sólo habla de estado: un punto junto al rótulo y, fuera de la ficha de tinta, la cifra. */
  tone?: FigureTone;
  /** La cifra que manda: ficha de tinta, el doble de ancha. La cifra NUNCA se corta. */
  hero?: boolean;
  help?: string;
  /** No hay cifra que afirmar («—»). */
  muted?: boolean;
  /** Algo más dentro de la ficha (una barra de reparto, por ejemplo). */
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      title={help}
      className={clsx(
        'flex min-w-0 flex-col rounded-[22px] px-5 py-5 transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0',
        hero ? 'ink-card col-span-2 bg-neutral-950 text-white' : 'bg-surface shadow-card',
        className,
      )}
    >
      <p
        className={clsx(
          'flex items-center gap-2 text-xs font-semibold',
          hero ? 'text-white/60' : 'text-ink-muted',
        )}
      >
        {tone && (
          <span
            aria-hidden
            className={clsx('h-2 w-2 shrink-0 rounded-full', hero ? DOT_ON_INK[tone] : DOT[tone])}
          />
        )}
        <span className="truncate" title={label}>
          {label}
        </span>
      </p>
      <p
        className={clsx(
          // Se parte sólo en los espacios, nunca a mitad de cifra.
          'stat-num mt-2 text-balance leading-[1.05]',
          hero ? 'text-[32px] sm:text-[40px]' : 'text-[20px] sm:text-[22px] 2xl:text-[26px]',
          hero && (muted ? 'text-white/40' : 'text-white'),
          !hero && muted && 'text-ink-faint',
          !hero && !muted && tone === 'rose' && 'text-rose',
          !hero && !muted && tone === 'amber' && 'text-amber',
          !hero && !muted && tone !== 'rose' && tone !== 'amber' && 'text-ink',
        )}
      >
        {count && !muted ? (
          <Figure value={count.value} format={count.format} />
        ) : typeof value === 'string' ? (
          moneyParts(value)
        ) : (
          value
        )}
      </p>
      {caption && (
        <p className={clsx('mt-1.5 text-xs', hero ? 'text-white/60' : 'text-ink-muted')}>
          {caption}
        </p>
      )}
      {children}
      {foot && (
        <div
          className={clsx(
            'mt-auto flex flex-wrap items-center gap-x-2 gap-y-1 pt-3 text-micro',
            hero ? 'text-white/50' : 'text-ink-faint',
          )}
        >
          {foot}
        </div>
      )}
    </div>
  );
}

/** Reparto en una barra: cuánto de la cifra está sano y cuánto no. Va dentro de la ficha de tinta. */
export function SplitBar({
  parts,
}: {
  parts: Array<{ label: string; value: number; text: string; tone: 'ok' | 'bad' | 'plain' }>;
}) {
  const total = parts.reduce((s, p) => s + Math.max(p.value, 0), 0);
  if (total <= 0) return null;
  const color = { ok: 'bg-white', bad: 'bg-rose-400', plain: 'bg-white/35' } as const;
  return (
    <div className="mt-4">
      <div className="flex h-1.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
        {parts
          .filter((p) => p.value > 0)
          .map((p) => (
            <span
              key={p.label}
              className={clsx('grow-x h-full rounded-full', color[p.tone])}
              style={{ width: `${Math.max((p.value / total) * 100, 1.5)}%` }}
            />
          ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-micro text-white/60">
        {parts.map((p) => (
          <li key={p.label} className="inline-flex items-center gap-1.5">
            <span aria-hidden className={clsx('h-1.5 w-1.5 rounded-full', color[p.tone])} />
            {p.label} <span className="tabular-nums font-semibold text-white">{p.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const TAB =
  'inline-flex items-center gap-2 whitespace-nowrap rounded-pill px-3.5 py-1.5 text-sm font-semibold transition-colors duration-150 active:scale-[0.97] motion-reduce:transition-none';
const TAB_ON = 'bg-ink text-canvas';
const TAB_OFF = 'text-ink-muted hover:text-ink';

function Count({ n, on }: { n: number; on: boolean }) {
  return (
    <span
      className={clsx(
        'rounded-pill px-1.5 text-micro font-bold tabular-nums',
        on ? 'bg-canvas/20 text-canvas' : 'bg-surface-2 text-ink-muted',
      )}
    >
      {n}
    </span>
  );
}

export type PillTab = { id: string; label: string; icon?: ReactNode; count?: number };

/** Pestañas en píldora que navegan (cada una es una dirección). */
export function PillTabLinks({
  label,
  tabs,
  active,
}: {
  label: string;
  tabs: Array<PillTab & { href: string }>;
  active: string;
}) {
  return (
    <nav
      aria-label={label}
      className="flex w-fit max-w-full gap-1 overflow-x-auto rounded-pill bg-surface p-1 shadow-card"
    >
      {tabs.map((t) => (
        <Link
          key={t.id}
          href={t.href}
          aria-current={active === t.id ? 'page' : undefined}
          className={clsx(TAB, active === t.id ? TAB_ON : TAB_OFF)}
        >
          {t.icon}
          {t.label}
          {!!t.count && <Count n={t.count} on={active === t.id} />}
        </Link>
      ))}
    </nav>
  );
}

/** Pestañas en píldora que cambian lo que se ve sin navegar. */
export function PillTabButtons({
  label,
  tabs,
  active,
  onSelect,
}: {
  label: string;
  tabs: PillTab[];
  active: string;
  onSelect: (id: string) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex w-fit max-w-full gap-1 overflow-x-auto rounded-pill bg-surface p-1 shadow-card"
    >
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={active === t.id}
          onClick={() => onSelect(t.id)}
          className={clsx(TAB, active === t.id ? TAB_ON : TAB_OFF)}
        >
          {t.icon}
          {t.label}
          {!!t.count && <Count n={t.count} on={active === t.id} />}
        </button>
      ))}
    </div>
  );
}
