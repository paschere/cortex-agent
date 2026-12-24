'use client';

import { clsx } from 'clsx';
import { useState } from 'react';
import { ChartEmpty } from './ChartEmpty';
import { CHART_COLOR } from './colors';

/**
 * CASCADA: DE DÓNDE SE PARTIÓ, QUÉ SUMÓ Y QUÉ RESTÓ CADA CAUSA, ADÓNDE SE LLEGÓ.
 *
 * Horizontal a propósito: los nombres (clientes, productos, sedes) son largos y
 * en un teléfono una fila por causa se lee; veinte columnas angostas no. Cada
 * barra flota entre el nivel de antes y el de después, así el ojo sigue el
 * camino del total.
 *
 * Los totales no arrancan en cero cuando eso aplastaría los cambios (pasar de
 * $ 99 a $ 111 millones con causas de $ 1 millón): el eje se acerca al tramo
 * donde pasa todo y una nota lo dice. Las cifras llegan escritas del servidor
 * (`display`): este componente no formatea plata.
 */

export interface WaterfallStepView {
  label: string;
  kind: 'start' | 'delta' | 'end';
  value: number;
  from: number;
  to: number;
  display: string;
}

export interface WaterfallDomain {
  lo: number;
  hi: number;
  /** ¿El eje se cortó para que se vean los cambios? */
  truncated: boolean;
}

/** El tramo del eje: todo lo que pasa, con aire; desde cero sólo si no aplasta los cambios. */
export function waterfallDomain(steps: readonly WaterfallStepView[]): WaterfallDomain {
  const levels = steps.flatMap((s) => (s.kind === 'delta' ? [s.from, s.to] : [s.to]));
  if (!levels.length) return { lo: 0, hi: 1, truncated: false };
  const min = Math.min(...levels);
  const max = Math.max(...levels);
  const span = max - min || Math.abs(max) || 1;
  const fromZero = Math.min(0, min);
  // Si desde cero el tramo de los cambios ocupa menos de un cuarto del ancho, se acerca.
  const zoom = min > 0 && span / (max - fromZero || 1) < 0.25;
  const lo = zoom ? min - span * 0.35 : fromZero;
  const hi = max + span * 0.08;
  return { lo, hi: hi > lo ? hi : lo + 1, truncated: zoom };
}

function pct(n: number, d: WaterfallDomain): number {
  return Math.max(0, Math.min(100, ((n - d.lo) / (d.hi - d.lo)) * 100));
}

export function WaterfallChart({
  steps,
  goodWhen = 'up',
  name,
  className,
}: {
  steps: readonly WaterfallStepView[];
  goodWhen?: 'up' | 'down';
  name: string;
  className?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (steps.length < 2)
    return <ChartEmpty note="Sin cambios que mostrar" height={96} className={className} />;
  const domain = waterfallDomain(steps);

  return (
    <figure className={clsx('space-y-2.5', className)} aria-label={name}>
      <ul className="space-y-2">
        {steps.map((s, i) => {
          const total = s.kind !== 'delta';
          const a = total ? domain.lo : Math.min(s.from, s.to);
          const b = total ? s.to : Math.max(s.from, s.to);
          const left = pct(a, domain);
          const width = Math.max(0.8, pct(b, domain) - left);
          const good = s.value >= 0 === (goodWhen === 'up');
          const color = total ? CHART_COLOR.primary : good ? CHART_COLOR.emerald : CHART_COLOR.rose;
          return (
            <li
              key={`${s.kind}:${s.label}:${i}`}
              title={`${s.label}: ${s.display}`}
              onPointerEnter={() => setHover(i)}
              onPointerLeave={() => setHover(null)}
              className="grid grid-cols-[minmax(0,9rem)_1fr] items-center gap-3 transition-opacity duration-150 sm:grid-cols-[minmax(0,12rem)_1fr]"
              style={{ opacity: hover === null || hover === i ? 1 : 0.45 }}
            >
              <div className="min-w-0 text-xs">
                <div
                  className={clsx('truncate', total ? 'font-semibold text-ink' : 'text-ink-muted')}
                >
                  {s.label}
                </div>
                <div
                  className={clsx(
                    'tabular font-semibold',
                    total ? 'text-ink' : good ? 'text-emerald' : 'text-rose',
                  )}
                >
                  {s.display}
                </div>
              </div>
              <div className="relative h-4 rounded-sm bg-surface-2/60">
                <span
                  className="absolute top-0 h-4 rounded-sm"
                  style={{
                    left: `${left}%`,
                    width: `${width}%`,
                    background: color,
                    opacity: total ? 0.9 : 1,
                  }}
                />
              </div>
            </li>
          );
        })}
      </ul>
      {domain.truncated ? (
        <figcaption className="text-micro text-ink-faint">
          Las barras de los totales no arrancan en cero, para que se vean los cambios.
        </figcaption>
      ) : null}
    </figure>
  );
}
