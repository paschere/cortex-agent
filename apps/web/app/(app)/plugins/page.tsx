import { PageHeader } from '@/components/ui/page-header';
import { requireSession } from '@/lib/session';
import { getOrgScopedClient } from '@/lib/supabase/service';
import {
  PLUGIN_CATALOG,
  type PluginManifest,
  listInstalledPlugins,
  pluginManifestSchema,
  usesInternet,
} from '@cortex/agent-tools';
import { Puzzle } from 'lucide-react';
import { PluginsBoard } from './_components/PluginsBoard';
import type { PluginView } from './_components/shape';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Plugins · Cortex' };

/** El punto de partida de quien escribe su propio plugin: corto y válido. */
const EXAMPLE = {
  slug: 'mi_plugin',
  name: 'Precios de la competencia',
  tagline: 'Compara tus precios con los que se ven publicados en internet.',
  area: 'Mercado',
  author: 'Tu empresa',
  instructions:
    'Cuando compares precios, di siempre de dónde sale cada precio y su fecha. No inventes precios: si no aparece, dilo.',
  recipes: [
    {
      key: 'comparar',
      title: 'Comparar un producto',
      description: 'Busca el producto en internet y lo compara con tu precio.',
      instruction:
        'Busca «{{producto}}» en tiendas colombianas con web.search. Haz una tabla de tienda · precio · enlace, y compárala con nuestro precio de {{precio}}. Cierra con si estamos caros, en el rango o baratos.',
      params: [
        { key: 'producto', label: 'Producto', placeholder: 'taladro percutor 650W' },
        { key: 'precio', label: 'Tu precio', placeholder: '$ 289.000' },
      ],
      tools: ['web.search', 'web.scrape'],
    },
  ],
  routines: [],
};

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
export default async function PluginsPage() {
  const user = await requireSession();
  const installed = await listInstalledPlugins(getOrgScopedClient(user.organization.id)).catch(
    () => [],
  );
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
        isAdmin={user.role === 'org_admin'}
        example={JSON.stringify(EXAMPLE, null, 2)}
      />
    </div>
  );
}
