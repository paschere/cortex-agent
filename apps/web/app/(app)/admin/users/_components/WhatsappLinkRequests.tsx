'use client';

import { MessageCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

/**
 * QUIÉN PIDE USAR CORTEX POR WHATSAPP (0263). «Vincular» hace exactamente lo
 * mismo que vincular a mano en WhatsApp (`POST /api/whatsapp/links`, sólo
 * administradores): el número queda operando con los permisos de esa persona.
 * Por eso se muestra el número completo y el nombre antes de tocar.
 */
export function WhatsappLinkRequests({
  requests,
}: {
  requests: ReadonlyArray<{ userId: string; name: string; phone: string; when: string }>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function link(userId: string, phone: string) {
    setBusy(userId);
    setError(null);
    const res = await fetch('/api/whatsapp/links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, phone }),
    }).catch(() => null);
    const data = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
    setBusy(null);
    if (!res?.ok) return setError(data?.error ?? 'No se pudo vincular.');
    router.refresh();
  }

  if (!requests.length) return null;
  return (
    <div className="px-5 py-4">
      <ul className="divide-y divide-border">
        {requests.map((r) => (
          <li key={r.userId} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
            <MessageCircle className="h-4 w-4 text-emerald" aria-hidden />
            <div className="min-w-0 flex-1 text-sm">
              <span className="font-semibold text-ink">{r.name}</span>{' '}
              <span className="tabular text-ink-muted">+{r.phone}</span>
              <span className="ml-2 text-micro text-ink-faint">{r.when}</span>
            </div>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => link(r.userId, r.phone)}
              className="inline-flex items-center rounded-pill bg-primary px-3.5 py-1.5 text-xs font-bold text-white hover:bg-primary-strong disabled:opacity-50"
            >
              {busy === r.userId ? 'Vinculando…' : 'Vincular'}
            </button>
          </li>
        ))}
      </ul>
      {error ? <p className="mt-2 text-xs text-rose">{error}</p> : null}
      <p className="mt-2 text-micro text-ink-faint">
        Vincular deja que ese número use Cortex con los permisos de esa persona. Si no reconoces el
        número, no lo vincules y confírmalo con ella.
      </p>
    </div>
  );
}
