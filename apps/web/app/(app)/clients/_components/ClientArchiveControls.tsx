'use client';

import { Panel, PanelHead } from '@/components/ui/panel';
import type { ActionResult } from '@/lib/clients/types';
import { Archive, ArchiveRestore, Loader2, Trash2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

/**
 * Archivar o restaurar al cliente desde su ficha, y borrarlo sólo cuando no
 * tiene nada colgado (el servidor lo comprueba y, si hay algo, dice qué).
 * Archivar es lo normal y se deshace; borrar no.
 */
export function ClientArchiveControls({
  clientId,
  clientName,
  archived,
  onArchive,
  onRestore,
  onDelete,
}: {
  clientId: string;
  clientName: string;
  archived: boolean;
  onArchive: (id: string) => Promise<ActionResult>;
  onRestore: (id: string) => Promise<ActionResult>;
  onDelete: (id: string) => Promise<ActionResult>;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function run(fn: () => Promise<ActionResult>, then?: () => void) {
    setMsg(null);
    start(async () => {
      const r = await fn();
      setMsg({ ok: r.ok, text: r.ok ? (r.note ?? 'Listo.') : (r.error ?? 'No se pudo.') });
      if (r.ok) {
        then?.();
        router.refresh();
      }
    });
  }

  const BTN =
    'inline-flex min-h-9 items-center gap-1.5 rounded-pill border border-border-strong bg-surface px-3.5 text-xs font-bold text-ink transition-colors duration-150 hover:bg-surface-2 disabled:opacity-50 motion-reduce:transition-none';

  return (
    <Panel>
      <PanelHead title={archived ? 'Cliente archivado' : 'Archivar'} />
      <div className="space-y-3 px-6 pb-5 pt-3 text-xs leading-snug text-ink-muted">
        <p>
          {archived
            ? 'No sale en la lista ni en las búsquedas, pero conserva todo lo suyo.'
            : 'Si ya no es cliente o se registró por error, archívalo: sale de la lista pero no se pierde nada y se puede restaurar.'}
        </p>
        <div className="flex flex-wrap gap-2">
          {archived ? (
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => onRestore(clientId))}
              className={BTN}
            >
              {pending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <ArchiveRestore className="h-3.5 w-3.5" aria-hidden />
              )}
              Restaurar
            </button>
          ) : (
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                if (window.confirm(`¿Archivar a ${clientName}? Se puede restaurar cuando quieras.`))
                  run(() => onArchive(clientId), () => router.push('/clients'));
              }}
              className={BTN}
            >
              {pending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Archive className="h-3.5 w-3.5" aria-hidden />
              )}
              Archivar
            </button>
          )}
          <button
            type="button"
            disabled={pending}
            onClick={() => {
              if (
                window.confirm(
                  `¿Borrar a ${clientName}? Sólo se puede si no tiene nada colgado, y no se deshace.`,
                )
              )
                run(() => onDelete(clientId), () => router.push('/clients'));
            }}
            className={`${BTN} text-rose`}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden />
            Borrar
          </button>
        </div>
        {msg && (
          <p
            aria-live="polite"
            className={`rounded-sm px-3 py-2 ${msg.ok ? 'bg-emerald-soft text-emerald' : 'bg-rose-soft text-rose'}`}
          >
            {msg.text}
          </p>
        )}
      </div>
    </Panel>
  );
}
