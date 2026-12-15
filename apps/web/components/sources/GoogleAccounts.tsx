'use client';

import {
  disconnectGoogleAccount,
  makeGoogleAccountPrimary,
  setGoogleAccountMeetImport,
  setGoogleAccountShared,
} from '@/app/(app)/integrations/google-account-actions';
import type { GoogleAccountView } from '@/lib/sources/overview';
import { clsx } from 'clsx';
import { Plus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

/**
 * Las cuentas de Google conectadas dentro de la tarjeta de Google: correo,
 * «Principal» y «Compartida con la empresa», con sus acciones. Las acciones son
 * server actions que vuelven a comprobar dueño y rol; aquí sólo se esconden los
 * botones que no corresponden.
 *
 * APRENDER DEL CORREO es opt-in POR CUENTA: conectar una cuenta no es consentir a
 * leer su correo. El interruptor llama a `/api/gmail/learning` con la cuenta, y
 * el servidor sólo lo acepta para cuentas propias. «Hacer principal» no lo toca.
 */

type Outcome = { ok: true; note: string } | { ok: false; error: string };

export function GoogleAccounts({ accounts }: { accounts: GoogleAccountView[] }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [message, setMessage] = useState<Outcome | null>(null);

  async function learn(id: string, action: 'start' | 'stop') {
    await run(id, async () => {
      const res = await fetch('/api/gmail/learning', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, window: '1m', account: id }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: unknown };
        return {
          ok: false as const,
          error:
            typeof data.error === 'string'
              ? data.error
              : 'No se pudo cambiar eso. Inténtalo otra vez en un momento.',
        };
      }
      return {
        ok: true as const,
        note:
          action === 'start'
            ? 'Listo: Cortex empieza a revisar el correo de esta cuenta. No copia los correos al cerebro.'
            : 'Cortex dejó de revisar el correo de esta cuenta. Lo ya aprendido se queda.',
      };
    });
  }

  const hasOwn = accounts.some((a) => a.mine);

  function run(id: string, action: () => Promise<Outcome>) {
    setMessage(null);
    setBusy(id);
    start(async () => {
      let r: Outcome;
      try {
        r = await action();
      } catch {
        r = { ok: false, error: 'No se pudo completar la acción. Intenta otra vez.' };
      }
      setMessage(r);
      setBusy(null);
      setConfirming(null);
      if (r.ok) router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-2 rounded-[14px] bg-canvas p-3">
      <p className="text-micro font-bold uppercase tracking-wide text-ink-faint">
        Cuentas de Google
      </p>
      <ul className="flex flex-col gap-2">
        {accounts.map((a) => (
          <li key={a.id} className="flex flex-col gap-1.5 rounded-[12px] bg-surface px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="min-w-0 truncate text-xs font-bold text-ink" title={a.email ?? ''}>
                {a.email ?? 'Cuenta sin correo registrado'}
              </span>
              {a.label && <span className="text-micro text-ink-muted">{a.label}</span>}
              {a.isPrimary && <Chip tone="ink">Principal</Chip>}
              {a.shared && <Chip tone="soft">Compartida con la empresa</Chip>}
            </div>
            {!a.mine && (
              <p className="text-micro text-ink-muted">
                {a.sharedBy ? `La compartió ${a.sharedBy}.` : 'La compartió otra persona.'} Cortex
                la consulta sólo para leer: no envía ni crea nada con ella, y lo que aprende de su
                correo sigue siendo de quien la conectó.
              </p>
            )}
            {a.mine && a.learning === 'on' && (
              <p className="text-micro text-ink-muted">
                Cortex revisa el correo nuevo de esta cuenta para avisarte y proponerte respuestas.
              </p>
            )}
            {a.mine && a.learning === 'paused' && (
              <p className="text-micro text-amber">
                {a.learningError ?? 'El aprendizaje de esta cuenta está en pausa.'}
              </p>
            )}
            {a.mine && (
              <div className="flex flex-wrap items-center gap-1.5">
                {a.learning === 'off' || a.learning === 'paused' ? (
                  <Pill
                    disabled={pending}
                    busy={busy === a.id}
                    onClick={() => learn(a.id, 'start')}
                  >
                    Aprender del correo de esta cuenta
                  </Pill>
                ) : a.learning === 'on' ? (
                  <Pill disabled={pending} busy={busy === a.id} onClick={() => learn(a.id, 'stop')}>
                    Dejar de aprender del correo
                  </Pill>
                ) : null}
                <Pill
                  disabled={pending}
                  busy={busy === a.id}
                  onClick={() => run(a.id, () => setGoogleAccountMeetImport(a.id, !a.meetImport))}
                >
                  {a.meetImport ? 'Dejar de importar reuniones' : 'Importar reuniones de Meet'}
                </Pill>
                {!a.isPrimary && !a.only && (
                  <Pill
                    disabled={pending}
                    busy={busy === a.id}
                    onClick={() => run(a.id, () => makeGoogleAccountPrimary(a.id))}
                  >
                    Hacer principal
                  </Pill>
                )}
                {a.canShare && (
                  <Pill
                    disabled={pending}
                    busy={busy === a.id}
                    onClick={() => run(a.id, () => setGoogleAccountShared(a.id, !a.shared))}
                  >
                    {a.shared ? 'Dejar de compartir' : 'Compartir con la empresa'}
                  </Pill>
                )}
                {confirming === a.id ? (
                  <span className="inline-flex flex-wrap items-center gap-1.5 text-micro text-ink">
                    <span>
                      {a.isPrimary && !a.only
                        ? 'Otra cuenta pasará a ser la principal. ¿Desconectar?'
                        : '¿Desconectar esta cuenta?'}
                    </span>
                    <Pill
                      danger
                      disabled={pending}
                      busy={busy === a.id}
                      onClick={() => run(a.id, () => disconnectGoogleAccount(a.id))}
                    >
                      Sí, desconectar
                    </Pill>
                    <Pill disabled={pending} onClick={() => setConfirming(null)}>
                      Cancelar
                    </Pill>
                  </span>
                ) : (
                  <Pill disabled={pending} onClick={() => setConfirming(a.id)}>
                    Desconectar
                  </Pill>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a
          href="/api/integrations/google?preset=all&add=1"
          className="inline-flex min-h-8 items-center gap-1.5 rounded-pill bg-ink px-3 text-xs font-bold text-surface transition-opacity hover:opacity-90"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden />{' '}
          {hasOwn ? 'Agregar otra cuenta de Google' : 'Conectar mi cuenta de Google'}
        </a>
        {message && (
          <output
            className={clsx('text-micro font-semibold', message.ok ? 'text-emerald' : 'text-rose')}
          >
            {message.ok ? message.note : message.error}
          </output>
        )}
      </div>
    </div>
  );
}

function Chip({ tone, children }: { tone: 'ink' | 'soft'; children: React.ReactNode }) {
  return (
    <span
      className={clsx(
        'inline-flex items-center rounded-pill px-2 py-0.5 text-micro font-bold',
        tone === 'ink' ? 'bg-ink text-surface' : 'bg-primary-soft text-primary',
      )}
    >
      {children}
    </span>
  );
}

function Pill({
  children,
  onClick,
  disabled,
  busy,
  danger,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={clsx(
        'inline-flex min-h-7 items-center rounded-pill px-2.5 text-micro font-bold transition-colors disabled:opacity-50',
        danger ? 'bg-rose text-white hover:opacity-90' : 'bg-surface-2 text-ink hover:bg-border',
      )}
    >
      {busy ? 'Un momento…' : children}
    </button>
  );
}
