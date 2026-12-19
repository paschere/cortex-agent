'use client';

import { Button } from '@/components/ui/button';
import { Panel } from '@/components/ui/panel';
import { clsx } from 'clsx';
import { FlaskConical, Loader2, PauseCircle, PlayCircle, Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { rehearseAction, saveRulesAction, setPauseAction } from '../actions';

type Pause = 'none' | 'actions' | 'all';
type Rule = 'normal' | 'ask' | 'read' | 'off';

interface Group {
  id: string;
  name: string;
  blurb: string;
  rule: Rule | 'mixed';
  calls: number;
  changes: number;
}

interface Rehearsal {
  seen: number;
  wouldBlock: number;
  wouldAsk: number;
  byFamily: Array<{ family: string; block: number; ask: number }>;
  examples: Array<{ toolId: string; verdict: 'block' | 'confirm' }>;
}

const fmt = new Intl.NumberFormat('es-CO');

const PAUSE_OPTIONS: Array<{ id: Pause; title: string; text: string; icon: typeof PlayCircle }> = [
  {
    id: 'none',
    title: 'Trabajando normal',
    text: 'Cortex hace lo que sus reglas le permiten.',
    icon: PlayCircle,
  },
  {
    id: 'actions',
    title: 'Solo consulta',
    text: 'Puede buscar y responder, pero no cambia, envía ni borra nada.',
    icon: Search,
  },
  {
    id: 'all',
    title: 'Pausa total',
    text: 'No usa ninguna herramienta. Solo conversa.',
    icon: PauseCircle,
  },
];

const RULES: Array<{ id: Rule; label: string }> = [
  { id: 'normal', label: 'Normal' },
  { id: 'ask', label: 'Pregunta antes' },
  { id: 'read', label: 'Solo consulta' },
  { id: 'off', label: 'Apagado' },
];

export function GovernanceConsole({
  pause,
  groups,
  updated,
}: {
  pause: Pause;
  groups: Group[];
  updated: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, Rule>>({});
  const [rehearsal, setRehearsal] = useState<Rehearsal | null>(null);
  const [showAll, setShowAll] = useState(false);

  const changed = Object.keys(draft).length > 0;
  const visible = useMemo(
    () =>
      showAll ? groups : groups.filter((g) => g.calls > 0 || g.rule !== 'normal' || draft[g.id]),
    [groups, showAll, draft],
  );

  const choose = (g: Group, r: Rule) => {
    setRehearsal(null);
    const next = { ...draft };
    if (r === g.rule) delete next[g.id];
    else next[g.id] = r;
    setDraft(next);
  };

  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, then?: () => void) =>
    start(async () => {
      setError(null);
      const r = await fn();
      if (!r.ok) setError(r.error ?? 'No se pudo.');
      else {
        then?.();
        router.refresh();
      }
    });

  return (
    <>
      {error && <Panel className="border-rose/40 p-3 text-sm text-rose">{error}</Panel>}

      <Panel className="p-4">
        <div className="mb-3 flex items-baseline justify-between">
          <div className="field-label">Estado de Cortex en la empresa</div>
          {updated && <span className="text-[11px] text-ink-faint">Último cambio {updated}</span>}
        </div>
        <div className="grid gap-2 md:grid-cols-3">
          {PAUSE_OPTIONS.map((o) => {
            const on = pause === o.id;
            const Icon = o.icon;
            return (
              <button
                key={o.id}
                type="button"
                disabled={pending || on}
                onClick={() => {
                  if (
                    o.id !== 'none' &&
                    !window.confirm(`¿Poner a Cortex en «${o.title}» para toda la empresa?`)
                  )
                    return;
                  run(() => setPauseAction(o.id));
                }}
                className={clsx(
                  'flex items-start gap-3 rounded-card border p-3 text-left transition-colors',
                  on
                    ? o.id === 'none'
                      ? 'border-emerald-500/60 bg-emerald-500/5'
                      : 'border-amber-500/60 bg-amber-500/5'
                    : 'border-border hover:bg-surface-2',
                )}
              >
                <Icon
                  className={clsx('mt-0.5 h-5 w-5 shrink-0', on ? 'text-ink' : 'text-ink-faint')}
                />
                <span>
                  <span className="block text-sm font-semibold text-ink">
                    {o.title}
                    {on && (
                      <span className="ml-2 text-[11px] font-normal text-ink-muted">· ahora</span>
                    )}
                  </span>
                  <span className="block text-xs text-ink-muted">{o.text}</span>
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-[11px] text-ink-faint">
          Se aplica en menos de un minuto, también a las tareas programadas. Queda registrado en la
          auditoría.
        </p>
      </Panel>

      <Panel className="p-4">
        <div className="mb-1 flex items-baseline justify-between">
          <div className="field-label">Qué puede hacer Cortex en cada área</div>
          <button
            type="button"
            className="text-xs text-ink-muted hover:text-ink"
            onClick={() => setShowAll(!showAll)}
          >
            {showAll ? 'Ver solo las que usa' : `Ver las ${groups.length} áreas`}
          </button>
        </div>
        <p className="mb-3 text-xs text-ink-muted">
          «Pregunta antes» pide permiso antes de cualquier cambio, aunque tenga un mandato. «Solo
          consulta» deja buscar pero no cambiar. «Apagado» no la usa.
        </p>
        <div className="divide-y divide-border">
          {visible.map((g) => {
            const current = draft[g.id] ?? g.rule;
            return (
              <div key={g.id} className="flex flex-col gap-2 py-2.5 md:flex-row md:items-center">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-ink">
                    {g.name}
                    {draft[g.id] && (
                      <span className="ml-2 text-[11px] text-amber-600">sin guardar</span>
                    )}
                  </div>
                  <div className="truncate text-xs text-ink-faint">
                    {g.calls > 0
                      ? `${fmt.format(g.calls)} usos en 30 días · ${fmt.format(g.changes)} cambios`
                      : 'Sin uso en 30 días'}
                  </div>
                </div>
                <div className="flex shrink-0 rounded-pill border border-border p-0.5">
                  {RULES.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      disabled={pending}
                      onClick={() => choose(g, r.id)}
                      className={clsx(
                        'rounded-pill px-2.5 py-1 text-xs',
                        current === r.id
                          ? r.id === 'off'
                            ? 'bg-rose-500/15 text-ink'
                            : r.id === 'normal'
                              ? 'bg-surface-2 text-ink'
                              : 'bg-amber-500/15 text-ink'
                          : 'text-ink-muted hover:text-ink',
                      )}
                    >
                      {r.label}
                    </button>
                  ))}
                  {current === 'mixed' && (
                    <span className="px-2 py-1 text-[11px] text-ink-faint">mixto</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {changed && (
          <div className="mt-4 space-y-3 rounded-card bg-surface-2 p-3">
            {rehearsal ? (
              <div className="text-sm text-ink">
                <div className="mb-1 font-semibold">
                  En los últimos 30 días ({fmt.format(rehearsal.seen)} acciones), con estas reglas:
                </div>
                <ul className="list-disc space-y-0.5 pl-5 text-xs text-ink-muted">
                  <li>
                    <strong className="text-ink">{fmt.format(rehearsal.wouldBlock)}</strong>{' '}
                    acciones que sí se hicieron habrían quedado bloqueadas.
                  </li>
                  <li>
                    <strong className="text-ink">{fmt.format(rehearsal.wouldAsk)}</strong> que se
                    hicieron sin preguntar habrían pedido permiso.
                  </li>
                  {rehearsal.wouldBlock + rehearsal.wouldAsk === 0 && (
                    <li>No habría cambiado nada de lo que pasó: es un cambio seguro.</li>
                  )}
                </ul>
              </div>
            ) : (
              <p className="text-xs text-ink-muted">
                Antes de guardar, mira qué habría pasado con estas reglas en lo que Cortex hizo de
                verdad.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    setError(null);
                    const r = await rehearseAction(draft, 'none');
                    if (r.ok) setRehearsal(r.rehearsal);
                    else setError(r.error);
                  })
                }
              >
                {pending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FlaskConical className="h-4 w-4" />
                )}
                Ensayar con los últimos 30 días
              </Button>
              <Button
                disabled={pending}
                onClick={() =>
                  run(
                    () => saveRulesAction(draft),
                    () => setDraft({}),
                  )
                }
              >
                Guardar
              </Button>
              <Button
                variant="ghost"
                disabled={pending}
                onClick={() => {
                  setDraft({});
                  setRehearsal(null);
                }}
              >
                Descartar
              </Button>
            </div>
          </div>
        )}
      </Panel>
    </>
  );
}
