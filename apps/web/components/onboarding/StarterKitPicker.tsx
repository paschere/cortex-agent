'use client';

import { installCatalogAction } from '@/app/(app)/plugins/actions';
import { clsx } from 'clsx';
import { Check, MessageSquare, Puzzle, Workflow } from 'lucide-react';
import Link from 'next/link';
import { useState, useTransition } from 'react';

/**
 * «ARRANCA CON ESTO»: 2–3 PLANTILLAS Y 1–2 PLUGINS PARA TU TIPO DE EMPRESA.
 *
 * La plantilla se arma en el chat (`trackers.define`, con su tarjeta de
 * aprobación: nada se crea sin un sí). El plugin lo instala aquí mismo quien
 * administra, con la misma acción y la misma revisión de /plugins.
 */

export interface StarterCardItem {
  id: string;
  name: string;
  why: string;
  /** Ya existe en la empresa (tabla con ese nombre, o plugin prendido). */
  done: boolean;
}

export interface StarterKitView {
  preset: string;
  label: string;
  templates: StarterCardItem[];
  plugins: StarterCardItem[];
}

const BTN =
  'inline-flex items-center gap-1.5 rounded-pill border border-border-strong bg-surface px-3 py-1.5 text-xs font-bold text-ink transition-colors hover:bg-surface-2 disabled:opacity-50';

export function templatePrompt(t: Pick<StarterCardItem, 'id' | 'name'>): string {
  return `Quiero empezar a llevar «${t.name}». Toma la plantilla «${t.id}» de trackers.workflow_templates, explícame en dos líneas cómo queda (estados y qué se llena) y créala con trackers.define para que la apruebe.`;
}

export function StarterKitPicker({
  kits,
  initial,
  canInstall,
  chatHref,
  pluginsHref,
}: {
  kits: StarterKitView[];
  initial: string;
  canInstall: boolean;
  /** Prefijo del enlace al chat; se le pega el texto codificado. */
  chatHref: string;
  pluginsHref: string;
}) {
  const [preset, setPreset] = useState(initial);
  const [installed, setInstalled] = useState<Record<string, boolean>>({});
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const kit = kits.find((k) => k.preset === preset) ?? kits[0];
  if (!kit) return null;

  return (
    <section className="space-y-4 rounded-card border border-border bg-surface p-4">
      <header className="space-y-1">
        <h3 className="text-sm font-bold text-ink">Arranca con esto</h3>
        <p className="text-sm text-ink-muted">
          Lo que más usan las empresas de {kit.label.toLowerCase()}. Elige lo que te sirva; nada se
          crea sin que lo apruebes.
        </p>
        <div className="flex flex-wrap gap-1.5 pt-1" aria-label="Tipo de empresa">
          {kits.map((k) => (
            <button
              key={k.preset}
              type="button"
              aria-pressed={k.preset === preset}
              onClick={() => setPreset(k.preset)}
              className={clsx(
                'rounded-pill px-2.5 py-1 text-xs font-semibold transition-colors',
                k.preset === preset
                  ? 'bg-primary text-white'
                  : 'bg-surface-2 text-ink-muted hover:text-ink',
              )}
            >
              {k.label}
            </button>
          ))}
        </div>
      </header>

      <div className="space-y-2">
        <p className="field-label flex items-center gap-1.5">
          <Workflow className="h-3.5 w-3.5" aria-hidden /> Procesos listos
        </p>
        <ul className="grid gap-2 sm:grid-cols-3">
          {kit.templates.map((t) => (
            <li key={t.id} className="flex flex-col gap-2 rounded-sm border border-border p-3">
              <span className="text-sm font-semibold text-ink">{t.name}</span>
              <span className="flex-1 text-xs text-ink-muted">{t.why}</span>
              {t.done ? (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald">
                  <Check className="h-3.5 w-3.5" aria-hidden /> Ya la tienes
                </span>
              ) : (
                <Link href={`${chatHref}${encodeURIComponent(templatePrompt(t))}`} className={BTN}>
                  <MessageSquare className="h-3.5 w-3.5" aria-hidden /> Crearla
                </Link>
              )}
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2">
        <p className="field-label flex items-center gap-1.5">
          <Puzzle className="h-3.5 w-3.5" aria-hidden /> Plugins
        </p>
        <ul className="grid gap-2 sm:grid-cols-2">
          {kit.plugins.map((p) => {
            const on = p.done || installed[p.id];
            return (
              <li key={p.id} className="flex flex-col gap-2 rounded-sm border border-border p-3">
                <span className="text-sm font-semibold text-ink">{p.name}</span>
                <span className="flex-1 text-xs text-ink-muted">{p.why}</span>
                {on ? (
                  <Link
                    href={pluginsHref}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-emerald"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden /> Prendido · ver recetas
                  </Link>
                ) : canInstall ? (
                  <button
                    type="button"
                    disabled={pending}
                    className={BTN}
                    onClick={() =>
                      start(async () => {
                        const r = await installCatalogAction(p.id);
                        setNote(r.note);
                        if (r.ok) setInstalled((s) => ({ ...s, [p.id]: true }));
                      })
                    }
                  >
                    <Puzzle className="h-3.5 w-3.5" aria-hidden /> Prenderlo
                  </button>
                ) : (
                  <span className="text-xs text-ink-faint">Lo prende quien administra.</span>
                )}
              </li>
            );
          })}
        </ul>
        {note ? <output className="block text-xs text-ink-muted">{note}</output> : null}
      </div>
    </section>
  );
}
