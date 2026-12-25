import { PageHeader } from '@/components/ui/page-header';
import { requireSession } from '@/lib/session';
import { getOrgScopedClient } from '@/lib/supabase/service';
import {
  PLUGIN_CATALOG,
  PLUGIN_EXAMPLE,
  type PluginManifest,
  listInstalledPlugins,
  listPluginDrafts,
  pluginManifestSchema,
  usesInternet,
} from '@cortex/agent-tools';
import { Puzzle } from 'lucide-react';
import { PluginsBoard } from './_components/PluginsBoard';
import type { PluginDraftView, PluginView } from './_components/shape';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Plugins · Cortex' };

function view(
  m: PluginManifest,
  extra: Pick<PluginView, 'source' | 'installed' | 'enabled'>,
): PluginView {
  return {
    slug: m.slug,
    name: m.name,
    tagline: m.tagline,
    area: m.area,
    author: m.author,
    version: m.version,
    internet: usesInternet(m),
    recipes: m.recipes.map((r) => ({
      key: r.key,
      title: r.title,
      description: r.description,
      params: r.params.map((p) => ({
        key: p.key,
        label: p.label,
        required: p.required,
        ...(p.placeholder ? { placeholder: p.placeholder } : {}),
      })),
    })),
    routines: m.routines.map((r) => ({
      key: r.key,
      title: r.title,
      when: r.when,
      cron: r.cron,
      recipe: r.recipe,
    })),
    ...extra,
  };
}

/**
 * PLUGINS: temas que se le suman a Cortex. Los del catálogo y los que sube la
 * empresa, con la misma revisión. Cualquiera ve los prendidos y usa sus
 * recetas; sólo un administrador instala, prende o apaga.
 */
export default async function PluginsPage({
  searchParams,
}: {
  searchParams: Promise<{ borrador?: string }>;
}) {
  const user = await requireSession();
  const { borrador } = await searchParams;
  const db = getOrgScopedClient(user.organization.id);
  const isAdmin = user.role === 'org_admin';
  const [installed, rawDrafts] = await Promise.all([
    listInstalledPlugins(db).catch(() => []),
    isAdmin ? listPluginDrafts(db).catch(() => []) : Promise.resolve([]),
  ]);
  // Lo que se abre en el editor es el manifiesto tal cual: la revisión se
  // vuelve a correr al tocar «Revisar» y otra vez al instalar.
  const drafts: PluginDraftView[] = rawDrafts.map((d) => ({
    id: d.id,
    name: d.name,
    request: d.request,
    createdAt: d.createdAt,
    json: JSON.stringify(d.manifest, null, 2),
  }));
  const bySlug = new Map(installed.map((p) => [p.slug, p]));
  const catalog = PLUGIN_CATALOG.map((raw) => pluginManifestSchema.parse(raw));
  const plugins: PluginView[] = [
    ...catalog.map((m) => {
      const mine = bySlug.get(m.slug);
      return view(mine?.manifest ?? m, {
        source: 'catalog',
        installed: !!mine,
        enabled: mine?.enabled ?? false,
      });
    }),
    ...installed
      .filter((p) => p.source === 'upload')
      .map((p) => view(p.manifest, { source: 'upload', installed: true, enabled: p.enabled })),
  ];
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Plugins"
        subtitle="Temas que le sumas a Cortex: cómo trabaja, recetas listas para usar y rutinas. Se prenden por empresa y corren con los permisos de quien los usa."
        icon={<Puzzle className="h-5 w-5" aria-hidden />}
      />
      <PluginsBoard
        plugins={plugins}
        workspaceId={user.organization.id}
        isAdmin={isAdmin}
        example={JSON.stringify(PLUGIN_EXAMPLE, null, 2)}
        drafts={drafts}
        openDraft={borrador ?? null}
      />
    </div>
  );
}
