'use client';

import { Button } from '@/components/ui/button';
import { authClient } from '@/lib/auth-client';
import { authErrorMessage } from '@/lib/auth-error-message';
import { safeNextPath } from '@/lib/invite-landing';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import {
  AuthBody,
  AuthDocument,
  AuthError,
  AuthField,
  AuthMasthead,
  AuthTitle,
} from '../_components/AuthDocument';

/**
 * Quien entró con la contraseña temporal que le entregó quien la invitó
 * (lib/team/temp-password.ts) llega aquí antes de cualquier pantalla y la cambia
 * por una suya. Al cambiarla, el gancho `after` de lib/auth.ts quita la marca.
 */
function ChangePasswordForm() {
  const params = useSearchParams();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (next !== again) {
      setErr('Las dos contraseñas nuevas no coinciden. Escríbelas otra vez.');
      return;
    }
    if (next === current) {
      setErr('La contraseña nueva tiene que ser distinta de la temporal.');
      return;
    }
    setLoading(true);
    setErr(null);
    const { error } = await authClient.changePassword({
      currentPassword: current,
      newPassword: next,
      revokeOtherSessions: true,
    });
    setLoading(false);
    if (error) {
      setErr(
        authErrorMessage(
          error,
          'No se pudo cambiar. Revisa la contraseña temporal (la que te entregaron) e inténtalo de nuevo.',
        ),
      );
      return;
    }
    // Navegación completa: la próxima pantalla vuelve a leer la sesión ya sin la marca.
    window.location.href = safeNextPath(params.get('next')) ?? '/';
  }

  return (
    <AuthDocument>
      <AuthMasthead />
      <AuthBody>
        <AuthTitle hint="Entraste con una contraseña temporal. Cámbiala por una que solo tú conozcas; así nadie más puede entrar con tu cuenta.">
          Elige tu contraseña
        </AuthTitle>
        <form onSubmit={submit} className="space-y-3">
          <AuthField
            label="Contraseña temporal"
            mono
            type="password"
            required
            autoComplete="current-password"
            placeholder="La que te entregaron"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
          <AuthField
            label="Contraseña nueva"
            mono
            type="password"
            required
            minLength={10}
            autoComplete="new-password"
            placeholder="10 caracteres o más"
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
          <AuthField
            label="Repite la contraseña nueva"
            mono
            type="password"
            required
            minLength={10}
            autoComplete="new-password"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
          <Button type="submit" disabled={loading} className="w-full py-2.5">
            {loading ? 'Guardando…' : 'Guardar y entrar'}
          </Button>
        </form>
        {err && <AuthError>{err}</AuthError>}
      </AuthBody>
    </AuthDocument>
  );
}

export default function ChangePasswordPage() {
  return (
    <Suspense fallback={null}>
      <ChangePasswordForm />
    </Suspense>
  );
}
