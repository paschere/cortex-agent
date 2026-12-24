import type { SupabaseClient } from '@supabase/supabase-js';
import { type PluginManifest, pluginManifestSchema } from './manifest';

/**
 * PLUGINS INSTALADOS (0264). Todo con el cliente del espacio. Instalar y
 * prender/apagar lo hace la pantalla de un administrador, nunca una
 * herramienta del agente: el modelo no se da capacidades a sí mismo.
 */

export const COMPANY_PLUGINS_TABLE = 'company_plugins';

export interface InstalledPlugin {
  slug: string;
  manifest: PluginManifest;
  version: string;
  source: 'catalog' | 'upload';
  enabled: boolean;
  installedAt: string;
}

function rowToPlugin(r: Record<string, unknown>): InstalledPlugin | null {
  // Lo guardado se vuelve a validar: una fila tocada a mano no entra al prompt.
  const parsed = pluginManifestSchema.safeParse(r.manifest);
  if (!parsed.success) return null;
  return {
    slug: String(r.slug),
    manifest: parsed.data,
    version: String(r.version ?? parsed.data.version),
    source: r.source === 'upload' ? 'upload' : 'catalog',
    enabled: r.enabled !== false,
    installedAt: String(r.installed_at ?? ''),
  };
}

export async function listInstalledPlugins(db: SupabaseClient): Promise<InstalledPlugin[]> {
  const { data, error } = await db
    .from(COMPANY_PLUGINS_TABLE)
    .select('slug, manifest, version, source, enabled, installed_at')
    .order('installed_at', { ascending: true });
  if (error) throw error;
  return ((data ?? []) as Array<Record<string, unknown>>)
    .map(rowToPlugin)
    .filter((p): p is InstalledPlugin => p !== null);
}

/** Los prendidos. Nunca lanza: sin lectura, ningún plugin (el turno sigue). */
export async function enabledPlugins(db: SupabaseClient): Promise<PluginManifest[]> {
  try {
    return (await listInstalledPlugins(db)).filter((p) => p.enabled).map((p) => p.manifest);
  } catch {
    return [];
  }
}

/** Instala o actualiza (el manifiesto ya revisado). */
export async function installPlugin(
  db: SupabaseClient,
  input: { manifest: PluginManifest; source: 'catalog' | 'upload'; installedBy: string | null },
): Promise<void> {
  const { error } = await db.from(COMPANY_PLUGINS_TABLE).upsert(
    {
      slug: input.manifest.slug,
      manifest: input.manifest,
      version: input.manifest.version,
      source: input.source,
      enabled: true,
      installed_by: input.installedBy,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'organization_id,slug' },
  );
  if (error) throw error;
}

export async function setPluginEnabled(
  db: SupabaseClient,
  slug: string,
  enabled: boolean,
): Promise<void> {
  const { error } = await db
    .from(COMPANY_PLUGINS_TABLE)
    .update({ enabled, updated_at: new Date().toISOString() })
    .eq('slug', slug);
  if (error) throw error;
}

export async function uninstallPlugin(db: SupabaseClient, slug: string): Promise<void> {
  const { error } = await db.from(COMPANY_PLUGINS_TABLE).delete().eq('slug', slug);
  if (error) throw error;
}
