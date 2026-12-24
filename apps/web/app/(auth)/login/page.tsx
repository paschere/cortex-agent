'use client';

import { Button } from '@/components/ui/button';
import { authClient } from '@/lib/auth-client';
import { authErrorMessage } from '@/lib/auth-error-message';
import { safeNextPath } from '@/lib/invite-landing';
import { loginIdentifier } from '@/lib/team/phone-identity';
import { FileCheck2, Repeat2, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import {
  AuthBody,
  AuthDivider,
  AuthDocument,
  AuthError,
  AuthField,
  AuthMasthead,
  AuthTitle,
} from '../_components/AuthDocument';

const CLAIMS = [
  { icon: FileCheck2, text: 'Cada respuesta dice de qué sistema salió y cuándo se leyó' },
  { icon: Repeat2, text: 'Flujos reutilizables y rutinas que corren sin que estés encima' },
  { icon: ShieldCheck, text: 'Tú apruebas cada escritura, y toda acción queda registrada' },
];

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState<'google' | 'email' | 'sso' | null>(null);
  const [err, setErr] = useState<string | null>(null);

  /**
   * El destino que pidió el middleware, saneado.
   *
   * Iba SIN sanear: cualquiera podía mandar `/login?next=https://…` y esta
   * pantalla llevaba a la persona a otro dominio recién autenticada, con un
   * enlace salido de aquí. `safeNextPath` sólo deja pasar rutas internas; ver su
   * comentario. Se guarda en estado porque el enlace de «crear cuenta» se
   * renderiza en el servidor, donde no hay `window`.
   */
  const [next, setNext] = useState<string | null>(null);
  useEffect(() => {
    setNext(safeNextPath(new URLSearchParams(window.location.search).get('next')));
  }, []);

  function nextUrl() {
    return safeNextPath(new URLSearchParams(window.location.search).get('next')) ?? '/';
  }

  async function signInGoogle() {
    setLoading('google');
    setErr(null);
    try {
      await authClient.signIn.social({ provider: 'google', callbackURL: nextUrl() });
    } catch (e) {
      setErr(
        authErrorMessage(
          e,
          'No se pudo abrir el ingreso con Google. Inténtalo de nuevo o entra con tu correo y contraseña.',
        ),
      );
      setLoading(null);
    }
  }

  /** La cuenta de la empresa (Microsoft, Okta, Google Workspace…): se encuentra por el dominio del correo. */
  async function signInCompany() {
    const value = email.trim();
    if (!value.includes('@')) {
      setErr(
        'Escribe tu correo de la empresa arriba y vuelve a tocar «Entrar con la cuenta de mi empresa».',
      );
      return;
    }
    setLoading('sso');
    setErr(null);
    const { error } = await authClient.signIn.sso({ email: value, callbackURL: nextUrl() });
    if (error) {
      setErr(
        authErrorMessage(
          error,
          'Tu empresa todavía no tiene configurado el ingreso con su cuenta corporativa. Entra con tu correo y contraseña, o pídeselo a quien administra Cortex en tu empresa.',
        ),
      );
      setLoading(null);
    }
  }

  async function signInEmail(e: React.FormEvent) {
    e.preventDefault();
    setLoading('email');
    setErr(null);
    // Quien entró invitado por WhatsApp escribe su celular (0265).
    const { error } = await authClient.signIn.email({
      email: loginIdentifier(email),
      password,
      callbackURL: nextUrl(),
    });
    if (error) {
      setErr(
        authErrorMessage(
          error,
          'Ese correo (o celular) y esa contraseña no coinciden con ninguna cuenta. Revísalos e inténtalo de nuevo.',
        ),
      );
      setLoading(null);
    }
  }

  return (
    <AuthDocument>
      <AuthMasthead note="Inteligencia conectada a tu operación." />

      <AuthBody>
        <AuthTitle hint="Cortex responde con los sistemas que tu empresa ya usa, y te muestra de dónde salió cada dato.">
          Iniciar sesión
        </AuthTitle>

        <form onSubmit={signInEmail} className="space-y-3">
          <AuthField
            label="Correo o celular"
            mono
            type="text"
            inputMode="email"
            required
            autoComplete="username"
            placeholder="tu@empresa.com o 300 111 2233"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <AuthField
            label="Contraseña"
            mono
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <Button type="submit" disabled={loading !== null} className="w-full py-2.5">
            {loading === 'email' ? 'Iniciando sesión…' : 'Iniciar sesión'}
          </Button>
        </form>

        <AuthDivider />

        <Button
          type="button"
          variant="outline"
          onClick={signInGoogle}
          disabled={loading !== null}
          className="w-full py-2.5"
        >
          {loading === 'google' ? 'Redirigiendo…' : 'Continuar con Google'}
        </Button>

        <Button
          type="button"
          variant="outline"
          onClick={signInCompany}
          disabled={loading !== null}
          className="mt-2 w-full py-2.5"
        >
          {loading === 'sso' ? 'Buscando tu empresa…' : 'Entrar con la cuenta de mi empresa'}
        </Button>

        <div className="mt-4 flex items-center justify-between gap-3 text-xs">
          <Link href="/forgot-password" className="text-ink-faint hover:text-ink-muted">
            ¿Olvidaste tu contraseña?
          </Link>
          {/* El destino viaja con el enlace. Un invitado sin cuenta llega aquí
              con `?next=/accept-invitation/<id>` puesto por el middleware, y si
              este enlace no lo arrastra lo pierde justo al dar el paso que
              necesitaba dar — que es el caso normal de una invitación, no el
              raro. */}
          <Link
            href={`/signup${next ? `?next=${encodeURIComponent(next)}` : ''}`}
            className="font-semibold text-primary hover:underline"
          >
            Crear una cuenta
          </Link>
        </div>

        {err && <AuthError>{err}</AuthError>}
      </AuthBody>

      {/* A soft fade rather than a hard rule — structure without turning the
          card into a form. Used once, here, to separate the act of signing in
          from what signing in gets you. */}
      <div className="rule-double mx-6 sm:mx-8" />
      <ul className="divide-y divide-border px-6 pb-4 sm:px-8">
        {CLAIMS.map((c) => (
          <li
            key={c.text}
            className="flex items-start gap-2.5 py-2.5 text-xs leading-snug text-ink-muted"
          >
            <c.icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
            {c.text}
          </li>
        ))}
      </ul>
    </AuthDocument>
  );
}
