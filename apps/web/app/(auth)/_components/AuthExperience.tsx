'use client';

import { CortexSignature } from '@/components/ui/cortex-signature';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

/** Lo que Cortex ya tiene conectado al entrar: tres filas, como su ficha de trabajo. */
const CONNECTED = [
  { dot: 'bg-lime-200', label: 'Contabilidad', value: 'Siigo, Alegra, QuickBooks' },
  { dot: 'bg-amber-200', label: 'Conversaciones', value: 'Gmail, Outlook, WhatsApp' },
  { dot: 'bg-pink-300', label: 'Decisiones', value: 'Tú apruebas cada una' },
];

/**
 * EL MARCO DE ENTRAR Y CREAR CUENTA (diseño «minimal»).
 *
 * Suelo gris, una ficha negra que dice a qué se entra y la tarjeta blanca del
 * formulario al lado. Las demás pantallas de acceso (recuperar contraseña,
 * invitación, segundo factor) siguen siendo la tarjeta sola, centrada.
 */
export function AuthExperience({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // /acceso («Pide tu acceso», 0187) es la otra puerta de entrada: mismo marco.
  const signup = pathname === '/signup' || pathname === '/acceso';
  if (pathname !== '/login' && !signup) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4 py-8">
        <main className="w-full max-w-[25rem]">{children}</main>
      </div>
    );
  }
  return (
    <div className="flex min-h-screen flex-col bg-canvas text-ink">
      <header className="mx-auto flex w-full max-w-[1120px] items-center justify-between px-5 py-5 text-sm">
        <Link href="/" className="font-display flex items-center gap-2 text-xl text-ink">
          <CortexSignature className="h-6 w-6" />
          Cortex
        </Link>
        <Link href="/" className="font-medium text-ink-muted hover:text-ink">
          Explorar Cortex <span aria-hidden="true">↗</span>
        </Link>
      </header>
      <div className="stagger-rise mx-auto grid w-full max-w-[1120px] flex-1 items-stretch gap-5 px-5 pb-8 lg:grid-cols-[1.15fr_0.85fr]">
        <section
          aria-label="Bienvenido a Cortex"
          className="flex flex-col justify-between gap-10 rounded-[32px] bg-neutral-950 p-7 text-white shadow-pop sm:p-10"
        >
          <div>
            <p className="text-sm text-neutral-400">El conocimiento encuentra su siguiente paso.</p>
            <h2 className="font-display mt-4 text-[2.5rem] leading-[1.02] sm:text-[3.5rem]">
              {signup ? (
                <>
                  Tu próxima etapa
                  <br />
                  comienza aquí.
                </>
              ) : (
                <>
                  Bienvenido
                  <br />
                  de vuelta.
                </>
              )}
            </h2>
            <p className="mt-5 max-w-[26rem] text-base leading-relaxed text-neutral-300">
              {signup
                ? 'Conecta lo que tu empresa sabe con lo que tu equipo necesita hacer.'
                : 'Tus fuentes, tus conversaciones y tus próximos pasos. Vuelve a conectar con tu operación.'}
            </p>
          </div>
          <div className="rounded-[24px] bg-white/[0.06] p-5 ring-1 ring-white/10">
            <p className="flex items-center gap-2.5 text-sm text-neutral-200">
              <span aria-hidden className="h-2 w-2 rounded-full bg-green-400" />
              Cortex trabaja con lo que tu empresa ya usa
            </p>
            <ul className="mt-3 flex flex-col">
              {CONNECTED.map((c) => (
                <li key={c.label} className="flex items-center gap-3 py-2 text-sm">
                  <span aria-hidden className={`h-7 w-7 shrink-0 rounded-full ${c.dot}`} />
                  <span className="flex-1 text-neutral-100">{c.label}</span>
                  <span className="text-right text-neutral-400">{c.value}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
        <main className="flex items-center">
          <div className="w-full">{children}</div>
        </main>
      </div>
      <footer className="pb-6 text-center text-xs text-ink-faint">
        Cortex · Inteligencia conectada a tu operación.
      </footer>
    </div>
  );
}
