'use client';

import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { setJobFunctionAction } from '../actions';

/**
 * A QUÉ SE DEDICA ESTA PERSONA (0261). Cambia su «mi día» y su menú de WhatsApp;
 * no le da ni le quita permisos — eso es el rol. La lista llega del servidor
 * (JOB_FUNCTION_PROFILES): este componente no conoce las funciones.
 */

const SELECT_CLASS =
  'w-full max-w-xs rounded-sm border border-border-strong bg-surface px-3 py-2 text-sm text-ink transition-colors focus:border-primary focus:outline-none focus:ring-4 focus:ring-primary/15 disabled:opacity-60';

export function JobFunctionPicker({
  userId,
  current,
  options,
}: {
  userId: string;
  current: string | null;
  options: ReadonlyArray<{ id: string; label: string; who: string }>;
}) {
  const [value, setValue] = useState(current ?? '');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const who = options.find((o) => o.id === value)?.who;

  async function change(next: string) {
    const previous = value;
    setValue(next);
    setBusy(true);
    setNote(null);
    const result = await setJobFunctionAction({ userId, jobFunction: next || null });
    setBusy(false);
    if (!result.ok) {
      setValue(previous);
      setNote(result.error ?? 'No se pudo guardar.');
    } else setNote('Guardado. Su próximo «mi día» ya sale así.');
  }

  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2">
        <select
          aria-label="Función"
          className={SELECT_CLASS}
          value={value}
          disabled={busy}
          onChange={(e) => change(e.target.value)}
        >
          <option value="">Sin función (resumen general)</option>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        {busy ? <Loader2 className="h-4 w-4 animate-spin text-ink-faint" /> : null}
      </div>
      <p className="mt-1.5 text-micro text-ink-muted">
        {who ??
          'Elige a qué se dedica: cambia su «mi día» y lo que le ofrece Cortex en WhatsApp. No cambia sus permisos.'}
      </p>
      {note ? <p className="mt-1 text-micro text-ink-faint">{note}</p> : null}
    </div>
  );
}
