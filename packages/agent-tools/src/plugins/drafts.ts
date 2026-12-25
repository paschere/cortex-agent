import type { SupabaseClient } from '@supabase/supabase-js';
import { type PluginManifest, pluginManifestSchema } from './manifest';

/**
 * BORRADORES (0266): lo que Cortex escribió a pedido de alguien, ya revisado,
 * esperando a que un administrador lo lea en /plugins. Un borrador no entra al
 * prompt ni hace nada; instalarlo es otro paso, de otra persona.
 */

export const PLUGIN_DRAFTS_TABLE = 'company_plugin_drafts';
/** Más de esto por empresa sólo es ruido: se guardan los últimos. */
export const MAX_PLUGIN_DRAFTS = 20;

export interface PluginDraft {
  id: string;
  slug: string;
  name: string;
  request: string | null;
  createdAt: string;
  manifest: PluginManifest;
}

export async function savePluginDraft(
  db: SupabaseClient,
  input: { manifest: PluginManifest; request: string | null; createdBy: string | null },
): Promise<string> {
  const { data, error } = await db
    .from(PLUGIN_DRAFTS_TABLE)
    .insert({
      slug: input.manifest.slug,
      manifest: input.manifest,
      request: input.request?.slice(0, 1000) ?? null,
      created_by: input.createdBy,
    })
    .select('id')
    .single();
  if (error || !data) throw new Error(error?.message ?? 'No se pudo guardar el borrador.');
  // Poda: se quedan los últimos MAX_PLUGIN_DRAFTS. Si falla, sólo sobran filas.
  const { data: old } = await db
    .from(PLUGIN_DRAFTS_TABLE)
    .select('id')
    .order('created_at', { ascending: false })
    .range(MAX_PLUGIN_DRAFTS, MAX_PLUGIN_DRAFTS + 50);
  const stale = (old ?? []).map((r: { id: string }) => r.id);
  if (stale.length) await db.from(PLUGIN_DRAFTS_TABLE).delete().in('id', stale);
  return (data as { id: string }).id;
}

/** Los borradores de la empresa, el más nuevo primero. Uno que ya no valida se salta. */
export async function listPluginDrafts(db: SupabaseClient): Promise<PluginDraft[]> {
  const { data, error } = await db
    .from(PLUGIN_DRAFTS_TABLE)
    .select('id, slug, manifest, request, created_at')
    .order('created_at', { ascending: false })
    .limit(MAX_PLUGIN_DRAFTS);
  if (error) throw new Error(error.message);
  const out: PluginDraft[] = [];
  for (const row of (data ?? []) as Array<{
    id: string;
    slug: string;
    manifest: unknown;
    request: string | null;
    created_at: string;
  }>) {
    const parsed = pluginManifestSchema.safeParse(row.manifest);
    if (!parsed.success) continue;
    out.push({
      id: row.id,
      slug: row.slug,
      name: parsed.data.name,
      request: row.request,
      createdAt: row.created_at,
      manifest: parsed.data,
    });
  }
  return out;
}

export async function deletePluginDraft(db: SupabaseClient, id: string): Promise<void> {
  const { error } = await db.from(PLUGIN_DRAFTS_TABLE).delete().eq('id', id);
  if (error) throw new Error(error.message);
}
