'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';

/**
 * UNA CIFRA, BIEN ESCRITA.
 *
 * Dos cosas que comparten las fichas de contabilidad:
 *
 *  - `moneyParts`: el signo de pesos va más pequeño y más tenue que los
 *    dígitos, para que lo que se lea primero sea la cifra y no el símbolo.
 *  - `Figure`: la cifra sube desde cero al entrar. El servidor y el primer
 *    pintado ya traen el valor final (nada salta al hidratar, y quien pidió
 *    menos movimiento o tiene la pestaña oculta ve la cifra tal cual); el
 *    conteo sólo arranca cuando el navegador confirma que está pintando.
 */

const MONEY = /^(-?)\s?\$\s?(.+)$/;

/** «$ 1.245.549.626» → signo tenue + dígitos. Lo que no es plata pasa igual. */
export function moneyParts(text: string): ReactNode {
  const m = MONEY.exec(text);
  if (!m) return text;
  return (
    <>
      {m[1]}
      <span aria-hidden className="mr-[0.18em] align-[0.22em] text-[0.55em] font-medium opacity-55">
        $
      </span>
      <span className="sr-only">$ </span>
      {m[2]}
    </>
  );
}

const DURATION = 900;
const ease = (t: number) => 1 - (1 - t) ** 4;

export function Figure({
  value,
  format,
}: {
  value: number;
  /** Cómo se escribe: la misma función que usa el resto de la pantalla. */
  format: (n: number) => string;
}) {
  const [shown, setShown] = useState(value);
  const formatRef = useRef(format);
  formatRef.current = format;

  useEffect(() => {
    setShown(value);
    if (value === 0 || !Number.isFinite(value)) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame = 0;
    let start: number | null = null;
    const step = (now: number) => {
      if (start === null) start = now;
      const t = Math.min((now - start) / DURATION, 1);
      // Se cuenta en enteros: una cifra de plata con decimales a medio camino se lee como error.
      setShown(t >= 1 ? value : Math.round(value * ease(t)));
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    // Si el navegador deja de pintar a mitad de camino, la cifra no se queda a medias.
    const settle = window.setTimeout(() => {
      cancelAnimationFrame(frame);
      setShown(value);
    }, DURATION + 400);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(settle);
    };
  }, [value]);

  return (
    <span title={formatRef.current(value)} aria-label={formatRef.current(value)}>
      <span aria-hidden>{moneyParts(formatRef.current(shown))}</span>
    </span>
  );
}
