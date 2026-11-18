'use client';

import {
  type BulkSummary,
  type ChipValue,
  type MobileCard,
  type Progress,
  bulkTitle,
  mobileButtons,
  progressPct,
  progressText,
} from '@cortex/agent-tools/src/views/sheet-cuaderno';
import { clsx } from 'clsx';
import { Check, ChevronDown, ChevronRight, Filter, Loader2, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { StatusChip } from './theme';

/**
 * Piezas de la hoja «cuaderno»: barra masiva flotante, tarjetas del móvil, chip informativo y chips de
 * filtro. Sólo pintan: lo que se calcula vive en `sheet-cuaderno.ts` y las escrituras las hace Sheet.tsx
 * con las mismas puertas de siempre (servidor, rol, confirmación).
 */

type Action = { id: string; label: string; tone: string; confirm: boolean };

/** La barra masiva: abajo y centrada en el escritorio, de borde a borde en el móvil. */
export function FloatingBulkBar({
  summary,
  actions,
  busy,
  onAction,
  onClear,
}: {
  summary: BulkSummary;
  actions: Action[];
  busy: boolean;
  onAction: (a: Action) => void;
  onClear: () => void;
}) {
  const last = actions.length - 1;
  return (
    <div className="view-no-print pointer-events-none fixed inset-x-0 bottom-3 z-[75] flex justify-center px-3 sm:bottom-5">
      <div
        role="toolbar"
        aria-label="Acciones sobre las filas elegidas"
        className="pointer-events-auto flex max-w-full flex-wrap items-center gap-x-3 gap-y-2 rounded-card bg-[#1d1b3a] px-3.5 py-2.5 text-white shadow-pop max-sm:w-full"
      >
        <span className="text-sm font-semibold">{bulkTitle(summary.count, summary.noun)}</span>
        {summary.sums.length > 0 && (
          <span className="tabular hidden items-center gap-2 font-mono text-micro text-white/70 sm:flex">
            {summary.sums.map((s) => (
              <span key={s.col} title={s.label}>
                {s.text}
              </span>
            ))}
          </span>
        )}
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
        <span className="ml-auto flex items-center gap-1.5">
          {actions.map((a, i) => (
            <button
              key={a.id}
              type="button"
              disabled={busy}
              onClick={() => onAction(a)}
              className={clsx(
                'inline-flex h-9 items-center rounded-pill px-3.5 text-xs font-semibold disabled:opacity-50 sm:h-8',
                i === last && actions.length > 1
                  ? 'bg-white text-[#1d1b3a] hover:bg-white/90'
                  : 'border border-white/30 text-white hover:bg-white/10',
              )}
            >
              {a.label}
            </button>
          ))}
          <button
            type="button"
            onClick={onClear}
            aria-label="Quitar la selección"
            className="grid h-8 w-8 place-items-center rounded-pill text-white/70 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </span>
      </div>
    </div>
  );
}

/** «TRM 05 nov · 4.012,35». */
export function InfoChip({ chip }: { chip: ChipValue }) {
  return (
    <span
      title={chip.label}
      className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-pill bg-primary-soft px-2.5 text-micro font-semibold text-primary"
    >
      <span>
        {chip.label}
        {chip.when ? ` ${chip.when}` : ''}
      </span>
      <span aria-hidden>·</span>
      <span className="tabular font-mono">{chip.value}</span>
    </span>
  );
}

/** Un chip de filtro: «Estado: Pendiente +1»; su lista es la del filtro de la columna. */
export function FilterChip({
  label,
  selected,
  getValues,
  onChange,
}: {
  label: string;
  selected: Set<string> | undefined;
  /** Los valores de la columna; sólo se piden con la lista abierta. */
  getValues: () => string[];
  onChange: (s: Set<string>) => void;
}) {
  const [open, setOpen] = useState(false);
  const counts = new Map<string, number>();
  for (const v of open ? getValues() : []) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  const options = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'es', { numeric: true })).slice(0, 60);
  const picked = [...(selected ?? [])];
  const on = picked.length > 0;
  return (
    <span className="relative inline-flex shrink-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={clsx(
          'inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-pill border px-3 text-xs font-semibold',
          on ? 'border-primary/40 bg-primary-soft text-primary' : 'border-border bg-surface text-ink hover:bg-surface-2',
        )}
      >
        {on ? (
          <>
            {label}: {picked[0]}
            {picked.length > 1 ? ` +${picked.length - 1}` : ''}
          </>
        ) : (
          <>
            <Filter className="h-3 w-3 text-ink-faint" aria-hidden />
            {label}
          </>
        )}
        <ChevronDown className="h-3 w-3 opacity-60" aria-hidden />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-40 mt-1 w-56 rounded-sm border border-border bg-surface p-2 text-xs shadow-card">
          <ul className="scroll-slim max-h-56 space-y-0.5 overflow-auto">
            {options.map(([v, n]) => (
              <li key={v}>
                <label className="flex cursor-pointer items-center gap-2 rounded-sm px-1 py-1 hover:bg-surface-2">
                  <input
                    type="checkbox"
                    checked={selected?.has(v) ?? false}
                    onChange={(e) => {
                      const next = new Set(selected ?? []);
                      if (e.target.checked) next.add(v);
                      else next.delete(v);
                      onChange(next);
                    }}
                  />
                  <span className="min-w-0 flex-1 truncate">{v}</span>
                  <span className="tabular font-mono text-micro text-ink-faint">{n}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex justify-between">
            <button type="button" onClick={() => onChange(new Set())} className="text-micro font-semibold text-ink-muted hover:text-ink">
              Quitar
            </button>
            <button type="button" onClick={() => setOpen(false)} className="text-micro font-semibold text-primary">
              Listo
            </button>
          </div>
        </div>
      )}
    </span>
  );
}

export interface MobileGroup {
  key: string;
  label: string;
  fields: Array<{ label: string; value: string }>;
  progress: Progress | null;
  progressLabel: string;
  total: string;
  cards: Array<MobileCard & { picked: boolean; busy: boolean }>;
  closed: boolean;
}

/** El móvil: una tarjeta por fila, agrupadas; ✓ Aprobar / ✕ Rechazar con un toque. */
export function MobileSheetCards({
  groups,
  canAct,
  canApprove,
  canReject,
  canAdd,
  addLabel,
  onToggleGroup,
  onPick,
  onApprove,
  onReject,
  onAdd,
  onOpen,
}: {
  groups: MobileGroup[];
  canAct: boolean;
  canApprove: boolean;
  canReject: boolean;
  canAdd: boolean;
  addLabel: string;
  onToggleGroup: (key: string) => void;
  onPick: (id: string) => void;
  onApprove: (id: string) => void;
  onReject: (id: string) => void;
  onAdd: (groupKey: string) => void;
  onOpen?: (id: string) => void;
}) {
  return (
    <div className="space-y-3 pb-24" data-sheet-mobile>
      {groups.map((g) => (
        <section key={g.key} className="overflow-hidden rounded-card border border-border border-l-4 border-l-primary bg-surface">
          <button
            type="button"
            aria-expanded={!g.closed}
            onClick={() => onToggleGroup(g.key)}
            className="block w-full px-3 pb-2 pt-2.5 text-left"
          >
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              {g.closed ? <ChevronRight className="h-4 w-4" aria-hidden /> : <ChevronDown className="h-4 w-4" aria-hidden />}
              <span className="font-display text-lg font-medium text-ink">{g.label}</span>
              {g.fields.map((f) => (
                <span key={f.label} className="rounded-sm border border-border bg-surface-2 px-1.5 py-0.5 text-micro font-semibold text-ink">
                  {f.label} {f.value}
                </span>
              ))}
            </span>
            {g.progress && g.progress.total > 0 && (
              <span className="mt-2 flex items-center gap-2 text-micro text-ink-muted">
                <span className="relative h-1.5 flex-1 overflow-hidden rounded-pill bg-surface-2">
                  <span
                    className={clsx('absolute inset-y-0 left-0 rounded-pill', g.progress.rejected ? 'bg-rose' : 'bg-emerald')}
                    style={{ width: `${progressPct(g.progress)}%` }}
                  />
                </span>
                <span className="tabular font-mono">{progressText(g.progress, g.progressLabel)}</span>
                <span className="tabular font-mono font-semibold text-ink">{g.total}</span>
              </span>
            )}
          </button>
          {!g.closed && (
            <ul className="divide-y divide-border border-t border-border">
              {g.cards.map((c) => {
                const b = mobileButtons(c.status);
                return (
                  <li key={c.id} className={clsx('flex gap-2.5 px-3 py-2.5', c.picked && 'bg-primary-soft/60')}>
                    {canAct && (
                      <input
                        type="checkbox"
                        checked={c.picked}
                        onChange={() => onPick(c.id)}
                        aria-label={`Elegir ${c.title}`}
                        className="mt-1 h-5 w-5 shrink-0 accent-[rgb(var(--primary))]"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onOpen?.(c.id)}
                          className="min-w-0 truncate text-left font-mono text-sm font-semibold text-ink"
                        >
                          {c.title}
                          {c.badge && (
                            <span className="ml-1.5 rounded-sm bg-rose-soft px-1.5 py-0.5 text-micro font-semibold text-rose">{c.badge}</span>
                          )}
                        </button>
                        <span className="tabular shrink-0 font-display text-base font-medium text-ink">{c.amount}</span>
                      </div>
                      <div className="mt-0.5 flex items-start justify-between gap-2 text-micro text-ink-muted">
                        <span className="min-w-0 truncate">
                          {[c.subtitle, c.detail].filter(Boolean).join(' · ')}
                        </span>
                        {c.amountSub && <span className="tabular shrink-0 font-mono">{c.amountSub}</span>}
                      </div>
                      <div className="mt-2 flex items-center justify-between gap-2">
                        {c.status ? <StatusChip value={c.status} tone={null} /> : <span />}
                        {canAct && (b.approve || b.reject) && (
                          <span className="flex items-center gap-1.5">
                            {canReject && b.reject && (
                              <button
                                type="button"
                                disabled={c.busy}
                                onClick={() => onReject(c.id)}
                                aria-label={`Rechazar ${c.title}`}
                                className="grid h-11 w-11 place-items-center rounded-card border border-border bg-surface text-rose disabled:opacity-50"
                              >
                                <X className="h-5 w-5" aria-hidden />
                              </button>
                            )}
                            {canApprove && b.approve && (
                              <button
                                type="button"
                                disabled={c.busy}
                                onClick={() => onApprove(c.id)}
                                className="inline-flex h-11 items-center gap-1.5 rounded-card bg-emerald px-4 text-sm font-semibold text-white disabled:opacity-50"
                              >
                                {c.busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
                                Aprobar
                              </button>
                            )}
                          </span>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
              {canAdd && (
                <li>
                  <button type="button" onClick={() => onAdd(g.key)} className="flex h-11 w-full items-center gap-1.5 px-3 text-sm font-semibold text-primary">
                    <Plus className="h-4 w-4" aria-hidden /> {addLabel}
                  </button>
                </li>
              )}
            </ul>
          )}
        </section>
      ))}
      {groups.length === 0 && <p className="px-2 py-10 text-center text-sm text-ink-faint">Ningún renglón cumple los filtros.</p>}
    </div>
  );
}
