'use client';

import { Input } from '@/components/ui/input';
import { phoneInviteMessage, showPhone } from '@/lib/team/phone-identity';
import { clsx } from 'clsx';
import { Check, Copy, MessageCircle, Plus, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { type ReactNode, useState } from 'react';

/**
 * INVITAR POR WHATSAPP, PARA QUIEN NO USA CORREO (0265).
 *
 * Nombre y celular por fila; la función se elige una vez para todos. Al
 * enviar, cada fila vuelve con su enlace y su clave temporal, y un botón que
 * abre TU WhatsApp con el mensaje escrito para esa persona: el mensaje sale de
 * quien invita, nunca del número de la empresa (escribirle primero a un número
 * desde la línea de la empresa es la forma más rápida de que la bloqueen).
 * Al aceptar, su número queda conectado a Cortex.
 */

interface Row {
  name: string;
  phone: string;
}

interface Result {
  name: string;
  phone: string | null;
  status: string;
  message: string;
  id?: string | null;
  tempPassword?: string | null;
}

const BTN_PRIMARY =
  'inline-flex items-center gap-1.5 rounded-pill bg-primary px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-primary-strong disabled:opacity-50';

export function InviteByPhone({
  jobFunctions,
  inviterName,
  companyName,
}: {
  jobFunctions: ReadonlyArray<{ id: string; label: string; who: string }>;
  inviterName: string;
  companyName: string;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>([{ name: '', phone: '' }]);
  const [jobFunction, setJobFunction] = useState('');
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  const [copied, setCopied] = useState<string | null>(null);

  const ready = rows.filter(
    (r) => r.name.trim().length >= 2 && r.phone.replace(/\D/g, '').length >= 8,
  );

  async function send() {
    setSending(true);
    setErr(null);
    const res = await fetch('/api/team/invite-phone', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ people: ready, jobFunction: jobFunction || undefined }),
    }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { results?: Result[]; error?: string };
    setSending(false);
    if (!res?.ok) return setErr(data?.error ?? 'No se pudo invitar. Intenta de nuevo.');
    setResults(data.results ?? []);
    const failed = new Set(
      (data.results ?? []).filter((r) => r.status !== 'sent').map((r) => r.name),
    );
    setRows((rs) => {
      const keep = rs.filter((r) => failed.has(r.name.trim()));
      return keep.length ? keep : [{ name: '', phone: '' }];
    });
    router.refresh();
  }

  function messageFor(r: Result): string | null {
    if (!r.id || !r.phone) return null;
    return phoneInviteMessage({
      name: r.name,
      inviterName,
      companyName,
      acceptUrl: `${window.location.origin}/accept-invitation/${r.id}`,
      phone: r.phone,
      password: r.tempPassword ?? null,
    });
  }

  let resultList: ReactNode = null;
  if (results.length)
    resultList = (
      <ul className="space-y-2">
        {results.map((r) => {
          const text = r.status === 'sent' ? messageFor(r) : null;
          return (
            <li
              key={`${r.name}:${r.phone}`}
              className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-sm border border-border bg-surface px-3 py-2.5"
            >
              <div className="min-w-0 flex-1 text-sm">
                <span className="font-semibold text-ink">{r.name}</span>{' '}
                {r.phone ? (
                  <span className="tabular text-ink-muted">{showPhone(r.phone)}</span>
                ) : null}
                <p
                  className={clsx('text-xs', r.status === 'sent' ? 'text-ink-muted' : 'text-rose')}
                >
                  {r.message}
                  {r.status === 'sent' && !r.tempPassword
                    ? ' Ya tenía cuenta: entra con su clave de siempre.'
                    : ''}
                </p>
              </div>
              {text && r.phone ? (
                <>
                  <a
                    href={`https://wa.me/${r.phone}?text=${encodeURIComponent(text)}`}
                    target="_blank"
                    rel="noreferrer"
                    className={BTN_PRIMARY}
                  >
                    <MessageCircle className="h-3.5 w-3.5" aria-hidden /> Mandar por WhatsApp
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(text);
                      setCopied(r.phone);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-ink-muted hover:text-ink"
                  >
                    {copied === r.phone ? (
                      <Check className="h-3.5 w-3.5" aria-hidden />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden />
                    )}
                    {copied === r.phone ? 'Copiado' : 'Copiar mensaje'}
                  </button>
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
    );

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-muted">
        Para quien no usa correo. Entra con su celular y una clave temporal, y al aceptar su
        WhatsApp queda conectado a Cortex. El mensaje lo mandas tú, desde tu WhatsApp.
      </p>
      <ul className="space-y-2">
        {rows.map((row, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: filas editables sin id propio
          <li key={i} className="grid grid-cols-[1fr_1fr_auto] items-center gap-2">
            <Input
              aria-label="Nombre"
              placeholder="Nombre"
              value={row.name}
              onChange={(e) =>
                setRows((rs) => rs.map((r, j) => (j === i ? { ...r, name: e.target.value } : r)))
              }
            />
            <Input
              aria-label="Celular"
              inputMode="tel"
              placeholder="300 111 2233"
              value={row.phone}
              onChange={(e) =>
                setRows((rs) => rs.map((r, j) => (j === i ? { ...r, phone: e.target.value } : r)))
              }
            />
            <button
              type="button"
              aria-label="Quitar fila"
              disabled={rows.length === 1}
              onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
              className="grid h-9 w-9 place-items-center rounded-pill text-ink-muted hover:bg-rose-soft hover:text-rose disabled:opacity-30"
            >
              <Trash2 className="h-4 w-4" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() => setRows((rs) => [...rs, { name: '', phone: '' }])}
        disabled={rows.length >= 20}
        className="inline-flex items-center gap-1 text-xs font-semibold text-primary"
      >
        <Plus className="h-3.5 w-3.5" aria-hidden /> Otra persona
      </button>
      {jobFunctions.length > 0 && (
        <div>
          <label htmlFor="phone-invite-function" className="field-label mb-1 block">
            ¿A qué se dedican?
          </label>
          <select
            id="phone-invite-function"
            value={jobFunction}
            onChange={(e) => setJobFunction(e.target.value)}
            className="h-[42px] w-full max-w-xs rounded-sm border border-border-strong bg-surface px-3 text-sm text-ink"
          >
            <option value="">Lo decido después</option>
            {jobFunctions.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={!ready.length || sending}
          onClick={send}
          className={BTN_PRIMARY}
        >
          {sending
            ? 'Preparando…'
            : `Preparar ${ready.length === 1 ? 'la invitación' : `${ready.length || ''} invitaciones`}`}
        </button>
        {err ? <span className="text-xs text-rose">{err}</span> : null}
      </div>
      {resultList}
    </div>
  );
}

/** «Por correo» o «Por WhatsApp»: las dos formas de invitar, en el mismo sitio. */
export function InviteChooser({ email, phone }: { email: ReactNode; phone: ReactNode }) {
  const [mode, setMode] = useState<'email' | 'phone'>('email');
  return (
    <div className="space-y-4">
      <div
        role="tablist"
        aria-label="Cómo invitar"
        className="inline-flex rounded-pill border border-border bg-surface-2 p-0.5"
      >
        {(
          [
            ['email', 'Por correo'],
            ['phone', 'Por WhatsApp (sin correo)'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={mode === id}
            onClick={() => setMode(id)}
            className={clsx(
              'rounded-pill px-3.5 py-1.5 text-xs font-bold transition-colors',
              mode === id ? 'bg-surface text-ink shadow-card' : 'text-ink-muted hover:text-ink',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div hidden={mode !== 'email'}>{email}</div>
      <div hidden={mode !== 'phone'}>{phone}</div>
    </div>
  );
}
