'use client';

import { Button } from '@/components/ui/button';
import { parseCsv } from '@/lib/datagrid/csv';
import { chipClass } from '@/lib/status-chip';
// Subrutas, no el barril: el barril arrastra módulos de Node y tumba el build del navegador.
import type { ClientImportResult } from '@cortex/agent-tools/src/clients/import';
import {
  IMPORT_FIELDS,
  type ImportField,
  type ImportMapping,
  guessMapping,
} from '@cortex/agent-tools/src/clients/import-plan';
import * as Dialog from '@radix-ui/react-dialog';
import { Loader2, Upload } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import {
  type ImportPreview,
  importClientsAction,
  previewClientImportAction,
  readClientSpreadsheetAction,
} from '../actions';

/**
 * IMPORTAR CLIENTES desde un CSV o un Excel, en tres pasos que se ven juntos:
 * 1. el archivo, 2. qué columna es qué (se adivina por el encabezado y se
 * puede cambiar), 3. la vista previa: cuáles son nuevos, cuáles YA existen (por
 * NIT o por nombre) y cuáles traen un dato que no cuadra. Nada se crea hasta
 * pulsar «Importar». Los que ya existen se saltan, salvo que se pida completarlos.
 */

const STATE_LABEL = {
  new: ['Nuevo', 'emerald'],
  duplicate: ['Ya existe', 'amber'],
  repeated: ['Repetido en el archivo', 'neutral'],
  invalid: ['No cuadra', 'rose'],
} as const;

const SELECT =
  'w-full rounded-sm border border-border bg-surface px-2 py-1.5 text-sm text-ink outline-none focus-visible:ring-2 focus-visible:ring-primary/20';

export function ImportClientsButton() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [table, setTable] = useState<string[][] | null>(null);
  const [fileName, setFileName] = useState('');
  const [mapping, setMapping] = useState<ImportMapping>({});
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [onDuplicate, setOnDuplicate] = useState<'skip' | 'update'>('skip');
  const [done, setDone] = useState<ClientImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function reset() {
    setTable(null);
    setFileName('');
    setMapping({});
    setPreview(null);
    setDone(null);
    setError(null);
    setOnDuplicate('skip');
    if (input.current) input.current.value = '';
  }

  function review(next: string[][], map: ImportMapping) {
    setPreview(null);
    startTransition(async () => {
      const p = await previewClientImportAction(next, map);
      if (!p.ok) setError(p.error ?? 'No pude revisar el archivo.');
      else {
        setError(null);
        setPreview(p);
      }
    });
  }

  function pickFile(file: File) {
    reset();
    setFileName(file.name);
    const isCsv = /\.(csv|txt)$/i.test(file.name);
    startTransition(async () => {
      let rows: string[][] | undefined;
      let guess: ImportMapping | undefined;
      if (isCsv) {
        rows = parseCsv(await file.text());
      } else {
        const form = new FormData();
        form.set('file', file);
        const r = await readClientSpreadsheetAction(form);
        if (!r.ok) return setError(r.error ?? 'No pude leer el archivo.');
        rows = r.table;
        guess = r.mapping;
      }
      if (!rows || rows.length < 2)
        return setError('El archivo no tiene filas: la primera debe ser el encabezado.');
      if (rows.length > 2001) return setError('Son más de 2.000 filas. Divide el archivo.');
      const map = guess ?? guessMapping(rows[0] ?? []);
      setTable(rows);
      setMapping(map);
      review(rows, map);
    });
  }

  function setField(field: ImportField, value: string) {
    const next: ImportMapping = { ...mapping, [field]: value === '' ? null : Number(value) };
    setMapping(next);
    if (table && next.name != null) review(table, next);
    else setPreview(null);
  }

  function submit() {
    if (!table) return;
    setError(null);
    startTransition(async () => {
      const r = await importClientsAction(table, mapping, onDuplicate);
      if (!r.ok || !r.result) return setError(r.error ?? 'No se pudo importar.');
      setDone(r.result);
      router.refresh();
    });
  }

  const header = table?.[0] ?? [];
  const canImport =
    !!preview && !done && (preview.counts.new > 0 || (onDuplicate === 'update' && preview.counts.duplicate > 0));

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <Dialog.Trigger asChild>
        <Button variant="outline">
          <Upload className="h-4 w-4" aria-hidden />
          Importar
        </Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/40 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[min(820px,95vw)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-card border border-border bg-surface p-6 shadow-pop outline-none">
          <Dialog.Title className="text-lg font-bold tracking-[-0.01em] text-ink">
            Importar clientes
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-sm leading-snug text-ink-muted">
            Sube un Excel o un CSV con una fila por cliente y el encabezado arriba. Antes de crear
            nada te muestro cuáles son nuevos y cuáles ya existen (por NIT o por nombre).
          </Dialog.Description>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <input
              ref={input}
              type="file"
              accept=".csv,.txt,.xlsx"
              aria-label="Archivo de clientes"
              className="text-sm"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) pickFile(f);
              }}
            />
            {pending && <Loader2 className="h-4 w-4 animate-spin text-ink-muted" aria-hidden />}
            {fileName && !pending && table && (
              <span className="text-xs text-ink-muted">
                {fileName} · {table.length - 1} fila{table.length === 2 ? '' : 's'}
              </span>
            )}
          </div>

          {error && (
            <p role="alert" className="mt-3 rounded-sm bg-rose-soft px-3 py-2 text-sm text-rose">
              {error}
            </p>
          )}

          {table && !done && (
            <>
              <h3 className="mt-5 text-sm font-semibold text-ink">Qué es cada columna</h3>
              <div className="mt-2 grid gap-3 sm:grid-cols-3">
                {IMPORT_FIELDS.map((f) => (
                  <label key={f.key} className="block text-xs font-semibold text-ink-muted">
                    {f.label}
                    {f.required ? ' *' : ''}
                    <select
                      className={`${SELECT} mt-1 font-normal`}
                      value={mapping[f.key] == null ? '' : String(mapping[f.key])}
                      onChange={(e) => setField(f.key, e.target.value)}
                    >
                      <option value="">{f.required ? 'Elige la columna' : 'No importar'}</option>
                      {header.map((h, i) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: la posición ES la columna
                        <option key={i} value={i}>
                          {h || `Columna ${i + 1}`}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              </div>
            </>
          )}

          {preview && !done && (
            <>
              <div className="mt-5 flex flex-wrap items-center gap-2 text-xs">
                {(Object.keys(STATE_LABEL) as Array<keyof typeof STATE_LABEL>).map((k) => (
                  <span key={k} className={chipClass(STATE_LABEL[k][1])}>
                    {preview.counts[k]} {STATE_LABEL[k][0].toLowerCase()}
                  </span>
                ))}
              </div>
              {preview.counts.duplicate > 0 && (
                <fieldset className="mt-3 border-0 p-0 text-sm">
                  <legend className="sr-only">Qué hacer con los que ya existen</legend>
                  <label className="mr-4 inline-flex items-center gap-1.5">
                    <input
                      type="radio"
                      checked={onDuplicate === 'skip'}
                      onChange={() => setOnDuplicate('skip')}
                    />
                    Saltarlos
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="radio"
                      checked={onDuplicate === 'update'}
                      onChange={() => setOnDuplicate('update')}
                    />
                    Completarlos con lo que traiga el archivo (no cambia su nombre)
                  </label>
                </fieldset>
              )}
              <div className="mt-3 max-h-64 overflow-auto rounded-sm border border-border">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-surface-2 text-ink-muted">
                    <tr>
                      <th className="px-2 py-1.5">Fila</th>
                      <th className="px-2 py-1.5">Nombre</th>
                      <th className="px-2 py-1.5">NIT</th>
                      <th className="px-2 py-1.5">Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.rows.map((r) => (
                      <tr key={r.line} className="border-t border-border align-top">
                        <td className="px-2 py-1.5 tabular">{r.line}</td>
                        <td className="px-2 py-1.5">{r.values.name || '—'}</td>
                        <td className="px-2 py-1.5 tabular">{r.values.nit ?? '—'}</td>
                        <td className="px-2 py-1.5">
                          <span className={chipClass(STATE_LABEL[r.state][1])}>
                            {STATE_LABEL[r.state][0]}
                          </span>
                          {r.reason && <p className="mt-1 text-ink-muted">{r.reason}</p>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {preview.shown < preview.counts.new + preview.counts.duplicate + preview.counts.repeated + preview.counts.invalid && (
                <p className="mt-1 text-xs text-ink-faint">
                  Muestro las primeras {preview.shown}: primero las que piden ojo. Todas cuentan al importar.
                </p>
              )}
            </>
          )}

          {done && (
            <div role="status" className="mt-5 rounded-sm bg-emerald-soft px-3 py-3 text-sm text-emerald">
              <p className="font-semibold">
                Creé {done.created} cliente{done.created === 1 ? '' : 's'}
                {done.updated ? ` y completé ${done.updated}` : ''}.
              </p>
              <p className="mt-1">
                Salté {done.skipped} que ya existían
                {done.invalid ? `; ${done.invalid} traían un dato que no cuadra` : ''}
                {done.repeated ? `; ${done.repeated} estaban repetidos en el archivo` : ''}.
              </p>
              {done.failed.length > 0 && (
                <ul className="mt-2 list-disc pl-5 text-rose">
                  {done.failed.slice(0, 10).map((f) => (
                    <li key={f.line}>
                      Fila {f.line} ({f.name}): {f.error}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="mt-6 flex justify-end gap-2">
            <Dialog.Close asChild>
              <Button type="button" variant="outline">
                {done ? 'Cerrar' : 'Cancelar'}
              </Button>
            </Dialog.Close>
            {!done && (
              <Button type="button" onClick={submit} disabled={pending || !canImport}>
                {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                Importar
                {preview
                  ? ` ${preview.counts.new + (onDuplicate === 'update' ? preview.counts.duplicate : 0)}`
                  : ''}
              </Button>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
