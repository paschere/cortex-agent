'use server';

import { requireSession } from '@/lib/session';
import { getOrgScopedClient } from '@/lib/supabase/service';
import {
  MODULE_KEYS,
  type PluginNote,
  catalogPlugin,
  deletePluginDraft,
  installPlugin,
  listTools,
  reviewPlugin,
  setPluginEnabled,
  uninstallPlugin,
} from '@cortex/agent-tools';
import { logger } from '@cortex/core';
import { revalidatePath } from 'next/cache';

/**
 * LO QUE SE CAMBIA DESDE PLUGINS. Instalar, prender, apagar y quitar son de un
 * administrador y de esta pantalla: ninguna herramienta del agente los tiene,
 * porque un plugin agrega instrucciones al prompt y el modelo no se da
 * capacidades a sí mismo. Todo plugin —del catálogo o subido— pasa por la
 * misma `reviewPlugin` antes de guardarse.
 */

export type PluginActionResult =
  | { ok: true; note: string; notes?: PluginNote[] }
  | { ok: false; note: string; notes?: PluginNote[] };

const UPLOAD_MAX_CHARS = 60_000;

function context() {
  return {
    knownToolIds: new Set(listTools().map((t) => t.id)),
    knownModules: new Set<string>(MODULE_KEYS),
  };
}

async function admin() {
  const user = await requireSession();
  if (user.role !== 'org_admin') return { user, refused: true as const };
  return { user, refused: false as const };
}

function done(): void {
  // El prompt se arma por turno; el menú y la pantalla leen esto en el layout.
  revalidatePath('/plugins');
}

/** Revisar un .json subido, sin instalar: lo que dirá la revisión. */
export async function reviewUploadAction(text: string): Promise<PluginActionResult> {
  const { refused } = await admin();
  if (refused) return { ok: false, note: 'Sólo un administrador sube plugins.' };
  if (!text || text.length > UPLOAD_MAX_CHARS)
    return { ok: false, note: 'El archivo está vacío o es demasiado grande (máximo 60 KB).' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, note: 'Eso no es un JSON válido. Revisa comas y comillas.' };
  }
  const review = reviewPlugin(raw, context());
  return review.ok
    ? { ok: true, note: `«${review.manifest?.name}» se puede instalar.`, notes: review.notes }
    : { ok: false, note: 'Todavía no se puede instalar.', notes: review.notes };
}

export async function installUploadAction(
  text: string,
  draftId?: string | null,
): Promise<PluginActionResult> {
  const { user, refused } = await admin();
  if (refused) return { ok: false, note: 'Sólo un administrador sube plugins.' };
  if (!text || text.length > UPLOAD_MAX_CHARS) return { ok: false, note: 'Archivo inválido.' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, note: 'Eso no es un JSON válido.' };
  }
  const review = reviewPlugin(raw, context());
  if (!review.ok || !review.manifest)
    return { ok: false, note: 'Todavía no se puede instalar.', notes: review.notes };
  if (catalogPlugin(review.manifest.slug))
    return {
      ok: false,
      note: `«${review.manifest.slug}» es el identificador de un plugin de Cortex. Ponle otro a tu versión.`,
    };
  try {
    await installPlugin(getOrgScopedClient(user.organization.id), {
      manifest: review.manifest,
      source: 'upload',
      installedBy: user.id,
    });
  } catch {
    return { ok: false, note: 'No se pudo guardar. Intenta de nuevo.' };
  }
  logger.info(`plugins: uploaded plugin installed (${review.manifest.slug}) by ${user.id}`);
  // Venía de un borrador de Cortex: ya cumplió. Si no se borra, sólo sobra.
  if (draftId)
    await deletePluginDraft(getOrgScopedClient(user.organization.id), String(draftId)).catch(
      () => undefined,
    );
  done();
  return {
    ok: true,
    note: `«${review.manifest.name}» quedó instalado y prendido.`,
    notes: review.notes,
  };
}

export async function installCatalogAction(slug: string): Promise<PluginActionResult> {
  const { user, refused } = await admin();
  if (refused) return { ok: false, note: 'Sólo un administrador instala plugins.' };
  const raw = catalogPlugin(String(slug));
  if (!raw) return { ok: false, note: 'No conozco ese plugin.' };
  const review = reviewPlugin(raw, context());
  if (!review.ok || !review.manifest)
    return { ok: false, note: 'Este plugin no pasó la revisión.', notes: review.notes };
  try {
    await installPlugin(getOrgScopedClient(user.organization.id), {
      manifest: review.manifest,
      source: 'catalog',
      installedBy: user.id,
    });
  } catch {
    return { ok: false, note: 'No se pudo instalar. Intenta de nuevo.' };
  }
  done();
  return { ok: true, note: `«${review.manifest.name}» quedó prendido.` };
}

export async function togglePluginAction(
  slug: string,
  enabled: boolean,
): Promise<PluginActionResult> {
  const { user, refused } = await admin();
  if (refused) return { ok: false, note: 'Sólo un administrador prende o apaga plugins.' };
  try {
    await setPluginEnabled(getOrgScopedClient(user.organization.id), String(slug), enabled);
  } catch {
    return { ok: false, note: 'No se pudo guardar el cambio.' };
  }
  done();
  return {
    ok: true,
    note: enabled ? 'Prendido.' : 'Apagado. Sus rutinas programadas siguen hasta que las pauses.',
  };
}

export async function uninstallPluginAction(slug: string): Promise<PluginActionResult> {
  const { user, refused } = await admin();
  if (refused) return { ok: false, note: 'Sólo un administrador quita plugins.' };
  try {
    await uninstallPlugin(getOrgScopedClient(user.organization.id), String(slug));
  } catch {
    return { ok: false, note: 'No se pudo quitar.' };
  }
  done();
  return { ok: true, note: 'Quitado.' };
}

/** Descartar un borrador que escribió Cortex. */
export async function discardDraftAction(id: string): Promise<PluginActionResult> {
  const { user, refused } = await admin();
  if (refused) return { ok: false, note: 'Sólo un administrador descarta borradores.' };
  try {
    await deletePluginDraft(getOrgScopedClient(user.organization.id), String(id));
  } catch {
    return { ok: false, note: 'No se pudo descartar. Intenta de nuevo.' };
  }
  done();
  return { ok: true, note: 'Borrador descartado.' };
}
