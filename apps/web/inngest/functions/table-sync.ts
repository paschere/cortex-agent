import { refreshFeedSource } from '@/lib/feed/api-source';
import { inngest } from '@/lib/inngest';
import type { JobContext, JobHandler } from '@/lib/jobs';
import { notify } from '@/lib/notifications/notify';
import { getOrgScopedClient, getSupabaseServiceClient } from '@/lib/supabase/service';
import {
  LOOKUP_COLUMNS,
  type RowLookupRow,
  SYNC_COLUMNS,
  type SyncOutcome,
  type TrackerSyncRow,
  applyTrackerSync,
  createTrackerSync,
  latestSheetForSync,
  markSyncRun,
  runRowLookup,
} from '@cortex/agent-tools';
import { logger } from '@cortex/core';

/**
 * TABLAS QUE SE LLENAN SOLAS (migración 0161).
 *
 * Cada 5 minutos: qué sincronizaciones tocan (`next_run_at` vencido). Cada una
 * corre en su propio evento y en su espacio: vuelve a leer la fuente con la
 * identidad de quien la creó (la API, la hoja), aplica la captura a la tabla
 * y, si entró o cambió algo, suena la campana de esa persona. Una fuente que
 * falla deja la sincronización en error con el motivo —visible en
 * `trackers.syncs`— y vuelve a intentar en el siguiente intervalo.
 *
 * LAS CONSULTAS POR FILA (0198) viajan por el MISMO reloj y el MISMO evento
 * (`table-sync/run` con `lookupId` en vez de `syncId`): no hay un trabajo nuevo
 * que registrar en el manifiesto. El despachador las toma cuando su
 * `next_run_at` vence y les pone un arrendamiento de 10 minutos para que dos
 * vueltas no se pisen; el ejecutor (`runRowLookup`) agenda la siguiente.
 *
 * `table-sync/setup` es la primera carga cuando hubo que cambiar cómo se lee
 * una API (la lista dentro de «data», columnas sin nombre): refresca con la
 * forma nueva, crea la tabla y avisa.
 */

const DISPATCH_CRON = '*/5 * * * *';

export const tableSyncDispatchJob: JobHandler = async ({ step }) => {
  // Sin alcance, y sólo aquí: «qué sincronizaciones tocan» abarca la
  // instalación. Cada una viaja en su evento con su espacio.
  const due = await step.run('find-due', async () => {
    const { data, error } = await getSupabaseServiceClient()
      .from('tracker_syncs')
      .select('id, organization_id')
      .eq('enabled', true)
      .lte('next_run_at', new Date().toISOString())
      .limit(500);
    if (error) throw error;
    return (data ?? []) as Array<{ id: string; organization_id: string }>;
  });
  if (due.length)
    await step.sendEvent(
      'sync-each',
      due.map((s) => ({
        name: 'table-sync/run' as const,
        data: { organizationId: s.organization_id, syncId: s.id },
      })),
    );

  // Consultas por fila que ya tocan. El arrendamiento se escribe aquí, antes de
  // mandar el evento: si el evento tarda, la siguiente vuelta del reloj no las
  // vuelve a despachar.
  const lookups = await step.run('find-due-lookups', async () => {
    const db = getSupabaseServiceClient();
    const { data, error } = await db
      .from('row_lookups')
      .select('id, organization_id')
      .eq('enabled', true)
      .lte('next_run_at', new Date().toISOString())
      .limit(200);
    if (error) throw error;
    const rows = (data ?? []) as Array<{ id: string; organization_id: string }>;
    if (rows.length) {
      const { error: leaseError } = await db
        .from('row_lookups')
        .update({ next_run_at: new Date(Date.now() + 10 * 60_000).toISOString() })
        .in(
          'id',
          rows.map((r) => r.id),
        );
      if (leaseError) throw leaseError;
    }
    return rows;
  });
  if (lookups.length)
    await step.sendEvent(
      'lookup-each',
      lookups.map((l) => ({
        name: 'table-sync/run' as const,
        data: { organizationId: l.organization_id, lookupId: l.id },
      })),
    );
  return { dispatched: due.length, lookups: lookups.length };
};

export const tableSyncDispatch = inngest.createFunction(
  { id: 'table-sync-dispatch' },
  { cron: DISPATCH_CRON },
  async (ctx) => tableSyncDispatchJob(ctx as unknown as JobContext),
);

async function ring(
  organizationId: string,
  userId: string,
  title: string,
  body: string,
  href: string,
  dedupeKey?: string,
) {
  await notify(getOrgScopedClient(organizationId), {
    userId,
    kind: 'table_sync',
    title,
    body,
    href,
    ...(dedupeKey ? { dedupeKey } : {}),
  }).catch((err) => logger.warn({ err, organizationId }, 'table sync notice failed'));
}

function summary(outcome: SyncOutcome): string {
  const parts = [
    outcome.inserted ? `${outcome.inserted} nuevas` : '',
    outcome.updated ? `${outcome.updated} cambiaron` : '',
  ].filter(Boolean);
  const sample = [...outcome.newLabels, ...outcome.changedLabels].slice(0, 3).join(', ');
  return `${parts.join(', ')}${sample ? `: ${sample}` : ''}.`;
}

/** Una vuelta de una consulta por fila: llama la API de cada fila que toca. */
async function runLookup(organizationId: string, lookupId: string) {
  const db = getOrgScopedClient(organizationId);
  const { data, error } = await db
    .from('row_lookups')
    .select(LOOKUP_COLUMNS)
    .eq('id', lookupId)
    .maybeSingle();
  if (error) throw error;
  const lookup = data as unknown as RowLookupRow | null;
  if (!lookup?.enabled) return { skipped: 'desactivada' };
  try {
    const outcome = await runRowLookup(db, lookup);
    const { data: t, error: trackerError } = await db
      .from('trackers')
      .select('slug')
      .eq('id', lookup.tracker_id)
      .maybeSingle();
    // Sólo arma el enlace del aviso: sin la tabla, el aviso apunta a /trackers.
    if (trackerError)
      logger.warn({ err: trackerError, lookupId }, 'row lookup tracker read failed');
    const slug = (t as { slug: string } | null)?.slug;
    for (const notice of outcome.notices)
      await ring(
        organizationId,
        lookup.created_by,
        notice.title,
        notice.body,
        slug ? `/trackers/${slug}` : '/trackers',
        notice.dedupeKey,
      );
    return {
      calls: outcome.calls,
      updated: outcome.updated,
      errors: outcome.errors,
      status: outcome.status,
    };
  } catch (err) {
    // La tabla desapareció o la base falló: se anota y se reintenta en 15 minutos.
    const message = err instanceof Error ? err.message : 'No se pudo consultar.';
    logger.warn({ err, lookupId }, 'row lookup run failed');
    await db
      .from('row_lookups')
      .update({
        last_run_at: new Date().toISOString(),
        last_status: 'error',
        last_error: message.slice(0, 500),
        next_run_at: new Date(Date.now() + 15 * 60_000).toISOString(),
      })
      .eq('id', lookupId);
    return { error: message };
  }
}

export const tableSyncRunJob: JobHandler = async ({ event, step }) => {
  const organizationId = event.data.organizationId as string | undefined;
  const syncId = event.data.syncId as string | undefined;
  const lookupId = event.data.lookupId as string | undefined;
  if (organizationId && lookupId && !syncId)
    return step.run('lookup', () => runLookup(organizationId, lookupId));
  if (!organizationId || !syncId) return { skipped: 'faltan datos en el evento' };

  return step.run('sync', async () => {
    const db = getOrgScopedClient(organizationId);
    const { data, error } = await db
      .from('tracker_syncs')
      .select(SYNC_COLUMNS)
      .eq('id', syncId)
      .maybeSingle();
    if (error) throw error;
    const sync = data as unknown as TrackerSyncRow | null;
    if (!sync?.enabled) return { skipped: 'desactivada' };
    try {
      await refreshFeedSource(db, sync.created_by, sync.source_id, organizationId).catch((err) => {
        // Una API que no respondió esta vez no borra la última captura buena:
        // se sincroniza con lo que hay y el error queda anotado. Con receta (0248)
        // NO: aplicar una copia vieja en silencio escondería que Google dejó de
        // contestar (p.ej. la conexión caducó); la sincronización queda en error.
        if (sync.spec) throw err;
        logger.warn({ err, syncId }, 'source refresh failed; using latest capture');
      });
      const found = await latestSheetForSync(db, sync);
      if (!found) throw new Error('La fuente no tiene una captura vigente con esa hoja.');
      const outcome = await applyTrackerSync(db, sync, found.sheet);
      await markSyncRun(db, sync, { ok: true, outcome });
      if (sync.notify && (outcome.inserted || outcome.updated)) {
        const { data: t, error: trackerError } = await db
          .from('trackers')
          .select('name, slug')
          .eq('id', sync.tracker_id)
          .maybeSingle();
        // Sólo da nombre y enlace al aviso: sin la tabla se avisa igual, genérico.
        if (trackerError)
          logger.warn({ err: trackerError, syncId }, 'table sync tracker read failed');
        const tracker = t as { name: string; slug: string } | null;
        await ring(
          organizationId,
          sync.created_by,
          `${tracker?.name ?? 'Tabla'}: ${outcome.inserted ? `${outcome.inserted} ${outcome.inserted === 1 ? 'fila nueva' : 'filas nuevas'}` : `${outcome.updated} ${outcome.updated === 1 ? 'fila cambió' : 'filas cambiaron'}`}`,
          summary(outcome),
          tracker ? `/trackers/${tracker.slug}` : '/trackers',
        );
      }
      return { inserted: outcome.inserted, updated: outcome.updated };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo sincronizar.';
      await markSyncRun(db, sync, { ok: false, error: message });
      return { error: message };
    }
  });
};

export const tableSyncRun = inngest.createFunction(
  { id: 'table-sync-run' },
  { event: 'table-sync/run' },
  async (ctx) => tableSyncRunJob(ctx as unknown as JobContext),
);

export const tableSyncSetupJob: JobHandler = async ({ event, step }) => {
  const d = event.data as {
    organizationId?: string;
    sourceId: string;
    sheetIndex: number;
    actorId: string;
    tracker: { slug: string; name: string };
    keyColumns: string[];
    intervalMinutes: number;
    notify: boolean;
  };
  if (!d.organizationId) return { skipped: 'sin espacio' };
  const organizationId = d.organizationId;
  return step.run('setup', async () => {
    const db = getOrgScopedClient(organizationId);
    try {
      await refreshFeedSource(db, d.actorId, d.sourceId, organizationId);
      const { tracker, outcome } = await createTrackerSync(db, {
        sourceId: d.sourceId,
        sheetIndex: d.sheetIndex,
        actorId: d.actorId,
        tracker: d.tracker,
        keyColumns: d.keyColumns,
        intervalMinutes: d.intervalMinutes,
        notify: d.notify,
      });
      await ring(
        organizationId,
        d.actorId,
        `La tabla ${tracker.name} ya se llena sola`,
        `Primera carga: ${outcome.inserted} filas. Se actualiza cada ${d.intervalMinutes} minutos.`,
        `/trackers/${tracker.slug}`,
      );
      return { inserted: outcome.inserted };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo preparar la sincronización.';
      await ring(
        organizationId,
        d.actorId,
        'No pude llenar la tabla desde la fuente',
        message,
        '/feed',
      );
      return { error: message };
    }
  });
};

export const tableSyncSetup = inngest.createFunction(
  { id: 'table-sync-setup' },
  { event: 'table-sync/setup' },
  async (ctx) => tableSyncSetupJob(ctx as unknown as JobContext),
);
