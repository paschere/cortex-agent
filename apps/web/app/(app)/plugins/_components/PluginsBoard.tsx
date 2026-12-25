'use client';

import { Panel } from '@/components/ui/panel';
import { workspaceHref } from '@/lib/workspace-context';
import { clsx } from 'clsx';
import {
  ArrowRight,
  CalendarClock,
  Check,
  Globe,
  Landmark,
  Puzzle,
  Radar,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import {
  type PluginActionResult,
  discardDraftAction,
  installCatalogAction,
  installUploadAction,
  reviewUploadAction,
  togglePluginAction,
  uninstallPluginAction,
} from '../actions';
import {
  type PluginDraftView,
  type PluginRecipeView,
  type PluginView,
  draftPrompt,
  recipePrompt,
  routinePrompt,
} from './shape';

const ICON: Record<string, typeof Puzzle> = {
  seo: Search,
  politica_tendencias: Radar,
  licitaciones: Landmark,
};

const BTN =
  'inline-flex items-center gap-1.5 rounded-pill border border-border-strong bg-surface px-3 py-1.5 text-xs font-bold text-ink transition-colors hover:bg-surface-2 disabled:opacity-50';
const BTN_PRIMARY =
  'inline-flex items-center gap-1.5 rounded-pill bg-primary px-3.5 py-1.5 text-xs font-bold text-white transition-colors hover:bg-primary-strong disabled:opacity-50';
const INPUT =
  'h-8 w-full rounded-pill border border-border-strong bg-surface px-3 text-xs text-ink outline-none placeholder:text-ink-faint focus:border-primary';

function chat(workspaceId: string, prompt: string): string {
  return workspaceHref(workspaceId, `/chat?prompt=${encodeURIComponent(prompt.slice(0, 4000))}`);
}

function Recipe({
  plugin,
  recipe,
  workspaceId,
}: {
  plugin: PluginView;
  recipe: PluginRecipeView;
  workspaceId: string;
}) {
  const [args, setArgs] = useState<Record<string, string>>({});
  const missing = recipe.params.some((p) => p.required && !args[p.key]?.trim());
  return (
    <li className="space-y-2 rounded-card border border-border bg-surface-2/50 p-3">
      <div>
        <p className="text-sm font-semibold text-ink">{recipe.title}</p>
        <p className="text-xs leading-relaxed text-ink-muted">{recipe.description}</p>
      </div>
      {recipe.params.length ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {recipe.params.map((p) => (
            <label key={p.key} className="block text-micro font-semibold text-ink-muted">
              {p.label}
              {p.required ? '' : ' (opcional)'}
              <input
                className={clsx(INPUT, 'mt-1')}
                placeholder={p.placeholder}
                value={args[p.key] ?? ''}
                onChange={(e) => setArgs((a) => ({ ...a, [p.key]: e.target.value }))}
              />
            </label>
          ))}
        </div>
      ) : null}
      <Link
        href={chat(workspaceId, recipePrompt(plugin, recipe, args))}
        aria-disabled={missing}
        className={clsx(BTN_PRIMARY, missing && 'pointer-events-none opacity-50')}
      >
        Hacerlo con Cortex <ArrowRight className="h-3.5 w-3.5" aria-hidden />
      </Link>
    </li>
  );
}

function PluginCard({
  plugin,
  workspaceId,
  isAdmin,
  act,
  busy,
}: {
  plugin: PluginView;
  workspaceId: string;
  isAdmin: boolean;
  act: (fn: () => Promise<PluginActionResult>) => void;
  busy: boolean;
}) {
  const Icon = ICON[plugin.slug] ?? Puzzle;
  const [open, setOpen] = useState(false);
  const on = plugin.installed && plugin.enabled;
  return (
    <Panel className="flex flex-col gap-3 p-5">
      <div className="flex items-start gap-3">
        <span
          className={clsx(
            'grid h-10 w-10 shrink-0 place-items-center rounded-sm',
            on ? 'bg-primary text-white' : 'bg-primary-soft text-primary',
          )}
        >
          <Icon className="h-5 w-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-bold text-ink">{plugin.name}</h3>
            {on ? (
              <span className="inline-flex items-center gap-1 rounded-pill bg-emerald-soft px-2 py-0.5 text-micro font-bold text-emerald">
                <Check className="h-3 w-3" aria-hidden /> Prendido
              </span>
            ) : plugin.installed ? (
              <span className="rounded-pill bg-surface-2 px-2 py-0.5 text-micro font-bold text-ink-muted">
                Apagado
              </span>
            ) : null}
            {plugin.internet ? (
              <span
                title="Busca en la web pública. Viajan las búsquedas, no los datos de tu empresa."
                className="inline-flex items-center gap-1 rounded-pill border border-border px-2 py-0.5 text-micro font-semibold text-ink-muted"
              >
                <Globe className="h-3 w-3" aria-hidden /> Usa internet
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 text-sm leading-relaxed text-ink-muted">{plugin.tagline}</p>
          <p className="mt-1 text-micro text-ink-faint">
            {plugin.area} ·{' '}
            {plugin.source === 'catalog' ? 'De Cortex' : `Subido · ${plugin.author}`} · v
            {plugin.version} · {plugin.recipes.length} recetas
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {isAdmin && !plugin.installed ? (
          <button
            type="button"
            disabled={busy}
            className={BTN_PRIMARY}
            onClick={() => act(() => installCatalogAction(plugin.slug))}
          >
            Prender
          </button>
        ) : null}
        {isAdmin && plugin.installed ? (
          <button
            type="button"
            disabled={busy}
            className={BTN}
            onClick={() => act(() => togglePluginAction(plugin.slug, !plugin.enabled))}
          >
            {plugin.enabled ? 'Apagar' : 'Prender'}
          </button>
        ) : null}
        {on ? (
          <button
            type="button"
            className={BTN}
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
          >
            {open ? 'Ocultar recetas' : 'Usar sus recetas'}
          </button>
        ) : null}
        {isAdmin && plugin.installed && plugin.source === 'upload' ? (
          <button
            type="button"
            disabled={busy}
            className="text-xs font-semibold text-ink-muted hover:text-rose"
            onClick={() => act(() => uninstallPluginAction(plugin.slug))}
          >
            Quitar
          </button>
        ) : null}
      </div>

      {on && open ? (
        <div className="space-y-3 border-t border-border pt-3">
          <ul className="space-y-2">
            {plugin.recipes.map((r) => (
              <Recipe key={r.key} plugin={plugin} recipe={r} workspaceId={workspaceId} />
            ))}
          </ul>
          {plugin.routines.length ? (
            <div className="space-y-1.5">
              <p className="field-label">Para que se haga solo</p>
              {plugin.routines.map((rt) => (
                <div
                  key={rt.key}
                  className="flex flex-wrap items-center gap-2 text-xs text-ink-muted"
                >
                  <CalendarClock className="h-3.5 w-3.5 text-ink-faint" aria-hidden />
                  <span>
                    <strong className="text-ink">{rt.title}</strong>, {rt.when}
                  </span>
                  <Link
                    href={chat(
                      workspaceId,
                      routinePrompt(
                        plugin,
                        rt,
                        plugin.recipes.find((r) => r.key === rt.recipe),
                      ),
                    )}
                    className="font-semibold text-primary hover:text-primary-strong"
                  >
                    Programarla
                  </Link>
                </div>
              ))}
              <p className="text-micro text-ink-faint">
                Programar una rutina te muestra la tarjeta para aprobarla. Nada corre solo sin tu
                sí.
              </p>
            </div>
          ) : null}
        </div>
      ) : null}
    </Panel>
  );
}

function Uploader({
  act,
  busy,
  example,
  drafts,
  openDraft,
}: {
  act: (fn: () => Promise<PluginActionResult>) => void;
  busy: boolean;
  example: string;
  drafts: PluginDraftView[];
  openDraft: string | null;
}) {
  const opened = drafts.find((d) => d.id === openDraft) ?? null;
  const [text, setText] = useState(opened?.json ?? '');
  // De qué borrador viene lo que está en el editor (se borra al instalarlo).
  const [draftId, setDraftId] = useState<string | null>(opened?.id ?? null);
  const [review, setReview] = useState<PluginActionResult | null>(null);
  const [checking, start] = useTransition();

  async function readFile(file: File) {
    if (file.size > 60_000) return setReview({ ok: false, note: 'El archivo pasa de 60 KB.' });
    setText(await file.text());
    setReview(null);
  }

  return (
    <Panel className="space-y-3 p-5">
      <div className="flex items-center gap-2">
        <Upload className="h-4 w-4 text-primary" aria-hidden />
        <h2 className="text-base font-bold text-ink">Sube tu propio plugin</h2>
      </div>
      <p className="text-sm text-ink-muted">
        Un plugin es un archivo <code className="text-xs">.json</code>: instrucciones de cómo
        trabajar un tema, recetas con sus datos y las herramientas de Cortex que usan, y rutinas
        sugeridas. No lleva código: corre con los permisos y aprobaciones de quien lo usa. Antes de
        instalarse se revisa.
      </p>
      {drafts.length ? (
        <div className="space-y-2">
          <p className="field-label flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5" aria-hidden /> Escritos por Cortex ({drafts.length})
          </p>
          <ul className="space-y-1.5">
            {drafts.map((d) => (
              <li
                key={d.id}
                className={clsx(
                  'flex flex-wrap items-center gap-x-3 gap-y-1 rounded-sm border px-3 py-2',
                  draftId === d.id ? 'border-primary bg-primary-soft' : 'border-border',
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink">{d.name}</p>
                  {d.request ? (
                    <p className="truncate text-xs text-ink-muted">Pedido: «{d.request}»</p>
                  ) : null}
                </div>
                <button
                  type="button"
                  className={BTN}
                  onClick={() => {
                    setText(d.json);
                    setDraftId(d.id);
                    setReview(null);
                  }}
                >
                  {draftId === d.id ? 'Abierto abajo' : 'Abrir para revisar'}
                </button>
                <button
                  type="button"
                  aria-label={`Descartar ${d.name}`}
                  disabled={busy}
                  className="grid h-8 w-8 place-items-center rounded-pill text-ink-muted hover:bg-rose-soft hover:text-rose"
                  onClick={() =>
                    act(async () => {
                      const r = await discardDraftAction(d.id);
                      if (r.ok && draftId === d.id) {
                        setText('');
                        setDraftId(null);
                      }
                      return r;
                    })
                  }
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <label className={clsx(BTN, 'cursor-pointer')}>
          Elegir archivo
          <input
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void readFile(f);
            }}
          />
        </label>
        <button
          type="button"
          className="text-xs font-semibold text-primary"
          onClick={() => {
            setText(example);
            setDraftId(null);
            setReview(null);
          }}
        >
          Empezar desde el ejemplo
        </button>
      </div>
      <textarea
        aria-label="El plugin en JSON"
        rows={10}
        spellCheck={false}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setReview(null);
        }}
        placeholder='{ "slug": "mi_plugin", "name": "…", "tagline": "…", "recipes": [ … ] }'
        className="w-full rounded-sm border border-border-strong bg-surface px-3 py-2 font-mono text-xs text-ink outline-none focus:border-primary"
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!text.trim() || checking}
          className={BTN}
          onClick={() => start(async () => setReview(await reviewUploadAction(text)))}
        >
          {checking ? 'Revisando…' : 'Revisar'}
        </button>
        <button
          type="button"
          disabled={!review?.ok || busy}
          className={BTN_PRIMARY}
          onClick={() =>
            act(async () => {
              const r = await installUploadAction(text, draftId);
              setReview(r);
              if (r.ok) {
                setText('');
                setDraftId(null);
              }
              return r;
            })
          }
        >
          Instalar
        </button>
      </div>
      {review ? (
        <output
          className={clsx(
            'block space-y-1.5 rounded-sm border px-3 py-2.5 text-xs',
            review.ok ? 'border-emerald/40 bg-emerald-soft/40' : 'border-rose/40 bg-rose-soft/40',
          )}
        >
          <p className="font-bold text-ink">{review.note}</p>
          {(review.notes ?? []).map((n) => (
            <p
              key={n.text}
              className={clsx(
                n.level === 'error'
                  ? 'text-rose'
                  : n.level === 'warning'
                    ? 'text-amber'
                    : 'text-ink-muted',
              )}
            >
              {n.level === 'error' ? '✕ ' : n.level === 'warning' ? '! ' : 'i '}
              {n.text}
            </p>
          ))}
        </output>
      ) : null}
    </Panel>
  );
}

/**
 * «DESCRÍBELO Y CORTEX LO ESCRIBE». Abre el chat: Cortex pregunta lo que
 * falte, escribe el manifiesto, lo pasa por la revisión y lo deja como
 * borrador (`plugins.draft`). Instalarlo sigue siendo de un administrador, aquí.
 */
function DescribePlugin({ workspaceId, isAdmin }: { workspaceId: string; isAdmin: boolean }) {
  const [text, setText] = useState('');
  const ready = text.trim().length >= 12;
  return (
    <Panel className="space-y-3 p-5">
      <div className="flex items-center gap-2">
        <Sparkles className="h-4 w-4 text-primary" aria-hidden />
        <h2 className="text-base font-bold text-ink">Descríbelo y Cortex lo escribe</h2>
      </div>
      <p className="text-sm text-ink-muted">
        Di qué quieres que haga, con tus palabras. Cortex lo arma con sus herramientas, lo revisa y
        lo deja como borrador
        {isAdmin
          ? ' aquí abajo para que lo leas e instales.'
          : ' para que quien administra lo instale.'}
      </p>
      <textarea
        aria-label="Qué quieres que haga el plugin"
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Que cada lunes revise los precios de la competencia en mis 10 productos principales y me diga dónde estoy caro."
        className="w-full rounded-sm border border-border-strong bg-surface px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-faint focus:border-primary"
      />
      {ready ? (
        <Link href={chat(workspaceId, draftPrompt(text))} className={BTN_PRIMARY}>
          <Sparkles className="h-3.5 w-3.5" aria-hidden /> Escribirlo con Cortex
        </Link>
      ) : (
        <span className={clsx(BTN_PRIMARY, 'pointer-events-none opacity-50')}>
          <Sparkles className="h-3.5 w-3.5" aria-hidden /> Escribirlo con Cortex
        </span>
      )}
    </Panel>
  );
}

export function PluginsBoard({
  plugins,
  workspaceId,
  isAdmin,
  example,
  drafts = [],
  openDraft = null,
}: {
  plugins: PluginView[];
  workspaceId: string;
  isAdmin: boolean;
  example: string;
  drafts?: PluginDraftView[];
  openDraft?: string | null;
}) {
  const router = useRouter();
  const [note, setNote] = useState<PluginActionResult | null>(null);
  const [busy, start] = useTransition();
  const act = (fn: () => Promise<PluginActionResult>) =>
    start(async () => {
      const r = await fn();
      setNote(r);
      if (r.ok) router.refresh();
    });
  const installed = plugins.filter((p) => p.installed);
  const available = plugins.filter((p) => !p.installed);
  return (
    <div className="space-y-6">
      {note ? (
        <output
          className={clsx('block text-sm font-semibold', note.ok ? 'text-emerald' : 'text-rose')}
        >
          {note.note}
        </output>
      ) : null}
      {installed.length ? (
        <section className="space-y-3">
          <h2 className="field-label">En tu empresa</h2>
          <div className="grid gap-4 lg:grid-cols-2">
            {installed.map((p) => (
              <PluginCard
                key={p.slug}
                plugin={p}
                workspaceId={workspaceId}
                isAdmin={isAdmin}
                act={act}
                busy={busy}
              />
            ))}
          </div>
        </section>
      ) : null}
      {available.length ? (
        <section className="space-y-3">
          <h2 className="field-label">Para agregar</h2>
          <div className="grid gap-4 lg:grid-cols-2">
            {available.map((p) => (
              <PluginCard
                key={p.slug}
                plugin={p}
                workspaceId={workspaceId}
                isAdmin={isAdmin}
                act={act}
                busy={busy}
              />
            ))}
          </div>
          {!isAdmin ? (
            <p className="text-xs text-ink-muted">
              Para prender uno, pídeselo a quien administra la empresa.
            </p>
          ) : null}
        </section>
      ) : null}
      <DescribePlugin workspaceId={workspaceId} isAdmin={isAdmin} />
      {isAdmin ? (
        <Uploader act={act} busy={busy} example={example} drafts={drafts} openDraft={openDraft} />
      ) : null}
    </div>
  );
}
