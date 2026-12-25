import { buildToolContext } from '@/lib/agent';
import { inngest } from '@/lib/inngest';
import { type JobContext, type JobHandler, enqueueJob } from '@/lib/jobs';
import { noteMailWorthSeeing, noteMailboxLearningStopped } from '@/lib/notifications/producers';
import { mustRead, mustReadList } from '@/lib/supabase/read';
import { getOrgScopedClient, getSupabaseServiceClient } from '@/lib/supabase/service';
import { runEmailIntake } from '@/lib/task-intake/email';
import {
  bogotaToday,
  importConfirmedDocuments,
  pollGmailSupplierInvoices,
  readMailPolicy,
  syncPaidFromLedger,
} from '@cortex/agent-tools';
import {
  type ArchivedThread,
  GMAIL_PERMALINK_PREFIX,
  type LearnContext,
  MAX_PROPOSALS_PER_DAY,
  createIntegrationsClient,
  draftReply,
  getSyncState,
  loadDigestPreferences,
  pauseOnLostAccess,
  planMailAlerts,
  planReplyProposals,
  proposeAction,
  runBackfillBatch,
  runDailySweep,
  withGoogleAccount,
  withinQuietHours,
} from '@cortex/agent-tools';
import { logger } from '@cortex/core';
import {
  type GmailSweepMailbox,
  buildGmailSweepPage,
  dispatchGmailSweepPage,
  intakeFlag,
} from './gmail-sweep-dispatcher';

/**
 * APRENDER DE UN BUZÓN DE GMAIL: la carga histórica y el barrido de cada
 * mañana, en la cola.
 *
 * ===========================================================================
 * LOS TRES TRABAJOS Y POR QUÉ SON TRES
 * ===========================================================================
 *   gmail/backfill.user   Una tanda del histórico de UNA persona, que al
 *                         terminar se vuelve a encolar si quedan páginas. Es
 *                         una escalera y no un bucle: cada peldaño cabe en el
 *                         `maxDuration=800` del puente, y lo que sobrevive
 *                         entre peldaños es una fila en la base, no memoria de
 *                         un proceso.
 *   gmail/sweep           El cron. Mira quién tiene buzón conectado y reparte.
 *   gmail/sweep.user      Lo de una persona: archivar lo que llegó y decidir
 *                         qué proponerle.
 *
 * Es la misma forma que `memory-derive.ts`, `learning-pass.ts` y
 * `actions-sweep.ts`: un repartidor sin espacio de trabajo (no hay sesión
 * detrás de un cron) y un trabajo por persona que sí lo tiene, para que un
 * buzón roto no se lleve por delante los demás y para que el reintento sea de
 * esa persona y no de todas.
 *
 * ===========================================================================
 * QUÉ HACE, EN ORDEN, Y QUÉ NO HACE
 * ===========================================================================
 * CONSULTA lo que llegó sin archivar hilos ni adjuntos. Las propuestas de aprendizaje son privadas y requieren confirmación.
 * PROPONE, como mucho cinco respuestas al día, sobre hilos de fuera que
 * esperan contestación — propuestas que quedan en /actions para que una persona
 * las apruebe, edite o descarte. NUNCA ENVÍA NADA solo.
 *
 * Y NO MANDA UN AVISO POR CADA COSA QUE ENCUENTRA. La regla de
 * `notifications/producers.ts` es explícita: nada que sea una COLA se avisa —
 * una propuesta esperando es estado, vive en /actions con su contador, y
 * seguirá siendo verdad mañana. El resumen de la mañana ya tiene su propio
 * canal (`inbox.deliver_digest`, al que cada persona se apunta). Lo único que
 * este trabajo avisa es lo que nadie más va a contar: que dejó de poder leer el
 * buzón.
 */

/**
 * Cada diez minutos, y ya no cada mañana.
 *
 * ERA DIARIO (6:10 en Bogotá) porque lo único que hacía era archivar, y archivar
 * puede esperar a mañana. Desde la 0126 este mismo barrido decide además de qué
 * INTERRUMPIR, y un aviso que llega ocho horas tarde no es un aviso. Diez
 * minutos y «al instante» son lo mismo para una persona; para Gmail son una
 * llamada al historial por buzón, que devuelve vacío casi siempre y no cuesta
 * cuota apreciable. El empuje de Gmail (Pub/Sub `users.watch`) daría segundos en
 * vez de minutos y se monta encima de esto sin tirar nada: el cron seguiría
 * siendo la red de seguridad de la que hoy es el único camino.
 *
 * LO QUE HUBO QUE MOVER AL CAMBIAR ESTO: el techo de propuestas de respuesta era
 * «cinco por barrido», que con un barrido diario es cinco al día y con uno cada
 * diez minutos son setecientas veinte. Ahora es un presupuesto de 24 horas que
 * se calcula abajo. Un número que sólo era correcto por la cadencia es
 * exactamente lo que se rompe al cambiarla.
 */
export const GMAIL_SWEEP_CRON = '*/10 * * * *';

/**
 * Cuántas personas barre una ejecución del reparto. Si hay más, la última fila
 * se vuelve el cursor de otro trabajo durable; el cron ya no abandona la cola.
 */
const MAX_MAILBOXES_PER_RUN = 200;

/**
 * El contexto de aprender de UNA cuenta. `integrationId` fija todas las llamadas
 * a Google a esa cuenta (nunca a la principal por descuido) y es la clave con la
 * que se busca su fila de estado. Ausente = la principal, como antes de la fase 2.
 */
function learnContext(
  organizationId: string,
  userId: string,
  integrationId?: string | null,
): LearnContext {
  const db = getOrgScopedClient(organizationId);
  const pinned = withGoogleAccount(
    { integrations: createIntegrationsClient(db, userId, logger) },
    integrationId,
  );
  return {
    organizationId,
    userId,
    integrationId: integrationId ?? null,
    db,
    integrations: pinned.integrations,
    logger,
    signal: undefined,
  };
}

/** La cuenta que nombra un evento, si la nombra (los eventos viejos no). */
function integrationOf(event: { data: Record<string, unknown> }): string | undefined {
  const id = event.data.integrationId;
  return typeof id === 'string' && id.length > 0 ? id : undefined;
}

// ---------------------------------------------------------------------------
// La carga histórica, una tanda
// ---------------------------------------------------------------------------

export const gmailBackfillUserJob: JobHandler = async ({ event, step }) => {
  const userId = event.data.userId as string | undefined;
  const organizationId = event.data.organizationId as string | undefined;
  const integrationId = integrationOf(event);
  if (!userId || !organizationId) return { skipped: 'faltan usuario o espacio de trabajo' };

  const result = await step.run('one-batch', async () => {
    const ctx = learnContext(organizationId, userId, integrationId);
    try {
      return await runBackfillBatch(ctx);
    } catch (err) {
      // Un permiso revocado no es un fallo que reintentar cada mañana: se
      // apaga el buzón, se anota por qué, y se avisa — esto último sí, porque
      // pide algo de la persona y no hay ninguna otra pantalla que lo cuente.
      if (await pauseOnLostAccess(ctx, err)) {
        await notifyLostAccess(organizationId, userId, integrationId);
        return null;
      }
      throw err;
    }
  });

  if (!result || result.skipped) {
    return { done: true, skipped: result?.skipped ?? 'acceso perdido' };
  }

  // La escalera: el siguiente peldaño se encola desde aquí. Si la cola no
  // acepta, la carga no se pierde — el barrido de mañana la retoma, porque
  // `runBackfillBatch` lee su cursor de la base y no de este proceso.
  if (result.more) {
    await enqueueJob('gmail/backfill.user', {
      userId,
      organizationId,
      ...(integrationId ? { integrationId } : {}),
    });
  }

  return {
    threads: result.threads,
    doneSoFar: result.doneSoFar,
    estimatedTotal: result.estimatedTotal,
    more: result.more,
    ...result.tally,
  };
};

// ---------------------------------------------------------------------------
// El reparto
// ---------------------------------------------------------------------------

export const gmailSweepDispatchJob: JobHandler = async ({ event, step }) => {
  const afterUserId =
    typeof event.data.afterUserId === 'string' && event.data.afterUserId.length > 0
      ? event.data.afterUserId
      : undefined;
  const afterStateId =
    typeof event.data.afterStateId === 'string' && event.data.afterStateId.length > 0
      ? event.data.afterStateId
      : undefined;
  const page = await step.run('find-mailboxes', async () => {
    // Sin espacio de trabajo, y sólo aquí: «qué buzones hay conectados» abarca
    // todos los espacios y no hay sesión detrás de un cron. Cada fila nombra el
    // suyo, y el trabajo por persona de abajo construye su handle a partir de
    // ese nombre — así que lo que se lea o escriba después vive dentro de un
    // solo espacio.
    const db = getSupabaseServiceClient();

    // Una fila de estado por CUENTA (0257). El cursor es (usuario, fila): sin la
    // fila, paginar por usuario partiría las cuentas de una misma persona. Un
    // cursor viejo (sólo `afterUserId`) se lee como «después de ese usuario».
    const base = await buildGmailSweepPage({
      afterUserId,
      afterStateId,
      pageSize: MAX_MAILBOXES_PER_RUN,
      load: async (after, limit, afterState): Promise<GmailSweepMailbox[]> => {
        let query = db
          .from('gmail_sync_state')
          .select('id, user_id, organization_id, integration_id')
          .eq('paused', false)
          .order('user_id', { ascending: true })
          .order('id', { ascending: true })
          .limit(limit);
        if (after && afterState) {
          query = query.or(`user_id.gt.${after},and(user_id.eq.${after},id.gt.${afterState})`);
        } else if (after) {
          query = query.gt('user_id', after);
        }
        const { data, error } = await query;
        if (error) throw new Error(`No se pudieron listar los buzones: ${error.message}`);
        const rows = (data ?? []) as Array<{
          id: string;
          user_id: string;
          organization_id: string;
          integration_id: string | null;
        }>;
        const primaryByUser = await primaryAccounts(
          db,
          rows.filter((r) => r.integration_id).map((r) => r.user_id),
        );
        return rows.map((r) => ({
          userId: r.user_id,
          organizationId: r.organization_id,
          stateId: r.id,
          ...(r.integration_id ? { integrationId: r.integration_id } : {}),
          ...(intakeFlag({ userId: r.user_id, integrationId: r.integration_id }, primaryByUser)
            ? {}
            : { intake: false }),
        }));
      },
    });

    // Tareas por correo (0226): quien las encendió entra al barrido aunque su
    // buzón no esté en el aprendizaje (no tiene fila en gmail_sync_state). Sólo
    // en la primera página, y sin repetir a nadie: se excluye a quien YA tiene un
    // barrido activo de su cuenta principal (o sin cuenta) en cualquier página.
    if (afterUserId) return base;
    const { data: intake, error: intakeError } = await db
      .from('task_intake_prefs')
      .select('user_id, organization_id')
      .eq('email_enabled', true)
      .limit(MAX_MAILBOXES_PER_RUN);
    // Las tareas por correo son un extra del barrido: si no se pueden leer, se
    // anota y se barren igual los buzones del aprendizaje, sin bloquearlos.
    if (intakeError) {
      logger.warn({ err: intakeError }, 'gmail-sweep: no se pudieron leer las tareas por correo');
      return base;
    }
    const intakeUsers = (intake ?? []) as Array<{ user_id: string; organization_id: string }>;
    const covered = await usersWithPrimarySweep(
      db,
      intakeUsers.map((r) => r.user_id),
    );
    const extra = intakeUsers
      .filter((r) => !covered.has(r.user_id))
      .map((r) => ({ userId: r.user_id, organizationId: r.organization_id }));
    return { ...base, mailboxes: [...base.mailboxes, ...extra] };
  });

  // Usuarios y continuación comparten el mismo paso. Inngest lo persiste; el
  // shim de pg-boss usa su variante estricta para que cualquier enqueue
  // rechazado lance y el trabajo padre sea reintentado.
  await dispatchGmailSweepPage(step, page);
  return { dispatched: page.mailboxes.length, continued: Boolean(page.nextAfterUserId) };
};

// ---------------------------------------------------------------------------
// Una persona
// ---------------------------------------------------------------------------

export const gmailSweepUserJob: JobHandler = async ({ event, step }) => {
  const userId = event.data.userId as string | undefined;
  const organizationId = event.data.organizationId as string | undefined;
  const integrationId = integrationOf(event);
  if (!userId || !organizationId) return { skipped: 'faltan usuario o espacio de trabajo' };

  // 0. Tareas por correo (0226) -------------------------------------------
  // Opt-in por persona, en su propio paso y ANTES del resto: no depende de que
  // el buzón esté en el aprendizaje, y un fallo aquí no toca lo demás (ni al
  // revés). Una tarea por mensaje que la persona se mandó a sí misma, a su alias
  // +cortex o etiquetó «Cortex»; nunca envía nada.
  // Una vez por persona: sólo con su cuenta principal (las demás cuentas llevan
  // `intake: false` desde el repartidor). Un evento sin la marca atiende, como antes.
  const tasksByEmail = await step.run('tasks-by-email', async () => {
    if (event.data.intake === false) return { skipped: 'otra cuenta de la persona' as const };
    try {
      return await runEmailIntake(organizationId, userId);
    } catch (err) {
      logger.warn(
        { err: (err as Error).message, organizationId },
        'gmail-sweep: tareas por correo falló',
      );
      return { failed: true as const };
    }
  });

  // 1. Consulta transitoria, sin archivar en el cerebro ------------------------------------
  const swept = await step.run('consult-new-mail-v2', async () => {
    const ctx = learnContext(organizationId, userId, integrationId);
    try {
      return await runDailySweep(ctx);
    } catch (err) {
      if (await pauseOnLostAccess(ctx, err)) {
        await notifyLostAccess(organizationId, userId, integrationId);
        return null;
      }
      throw err;
    }
  });

  if (!swept || swept.skipped) {
    return { skipped: swept?.skipped ?? 'acceso perdido', tasksByEmail };
  }

  // 2. De qué hay que enterarse AHORA --------------------------------------
  // Antes que proponer, y en su propio paso: un aviso llega tarde por minutos,
  // un borrador no. Si el modelo que redacta se cae, la interrupción ya salió.
  const alerted = await step.run('alert-worth-seeing', async () =>
    alertForMailbox(organizationId, userId, swept.documents, integrationId),
  );

  // 3. De qué merece la pena proponer algo ---------------------------------
  // Paso aparte a propósito, con la misma disciplina que `actions-sweep`: si el
  // modelo que redacta se cae, o la cuota se agota, eso no puede costarle a la
  // persona lo ya archivado, que es la parte irrecuperable.
  const proposed = await step.run('propose-replies', async () =>
    proposeForMailbox(organizationId, userId, swept.documents, integrationId),
  );

  // 4. Facturas de proveedor (0181, cuentas por pagar) ----------------------
  // Una vez por hora (el barrido corre cada diez minutos): los ZIP/XML de
  // factura electrónica de los últimos días que no se hayan mirado, al flujo
  // de aprobación; y de paso lo confirmado en la Bandeja y lo que el banco ya
  // pagó. Su propio paso: si falla, lo de arriba ya quedó.
  const payables = await step.run('supplier-invoices', async () => {
    if (new Date().getUTCMinutes() >= 10) return { skipped: 'no es la hora' as const };
    const ctx = learnContext(organizationId, userId, integrationId);
    try {
      const today = bogotaToday();
      const mail = await pollGmailSupplierInvoices(ctx.db, ctx, { today, userId, days: 3 });
      await importConfirmedDocuments(ctx.db, { today });
      await syncPaidFromLedger(ctx.db);
      return { created: mail.created, duplicates: mail.duplicates, errors: mail.errors.length };
    } catch (err) {
      logger.warn({ err, organizationId }, 'supplier invoice sweep failed');
      return { failed: true as const };
    }
  });

  return {
    via: swept.via,
    threads: swept.threads,
    capped: swept.capped,
    alerted,
    proposed,
    payables,
    tasksByEmail,
    ...swept.tally,
  };
};

/**
 * De lo archivado esta mañana, qué se le propone a esta persona.
 *
 * EL AGENTE AL QUE SE ATRIBUYE sale del espacio de trabajo, igual que en
 * `actions-sweep.ts`: una propuesta tiene que nombrar uno porque ejecutarla más
 * tarde construye un contexto de herramienta, y cada fila de auditoría de este
 * producto se escribe contra un agente. No hay sesión aquí de la que sacarlo.
 */
async function proposeForMailbox(
  organizationId: string,
  userId: string,
  documents: ArchivedThread[],
  integrationId?: string,
): Promise<number> {
  if (documents.length === 0) return 0;

  const db = getOrgScopedClient(organizationId);
  if (!(await readMailPolicy(db, userId)).replies) return 0;
  const state = await getSyncState(db, userId, integrationId);
  if (!state?.emailAddress || state.paused) return 0;

  const agentId = await defaultAgentId(organizationId);
  if (!agentId) return 0;

  // Un hilo sobre el que ya se propuso algo —lo aprobaran, lo descartaran o
  // siga esperando— no vuelve a proponerse. Descartar es una decisión.
  // Comprobadas, y no por formalismo: si esta lectura falla y se lee como
  // vacía, el barrido cree que nunca propuso nada sobre ningún hilo y vuelve a
  // proponerlo todo — incluido lo que alguien descartó ayer.
  const seen = mustReadList(
    await db.from('actions').select('origin_id').eq('origin_kind', 'email_thread').limit(5000),
    'las propuestas que ya existen sobre hilos de correo',
  ) as Array<{ origin_id: string | null }>;
  const alreadyProposed = new Set(
    seen.map((r) => r.origin_id).filter((id): id is string => Boolean(id)),
  );

  const me = mustRead(
    await db.from('users').select('name').eq('id', userId).maybeSingle(),
    'tu ficha del directorio',
  ) as { name: string | null } | null;
  const authorName = (me?.name ?? '').trim() || null;

  // EL TECHO ES DE 24 HORAS, no de este barrido. Con el barrido corriendo cada
  // diez minutos (0126), «cinco por barrido» serían setecientas veinte al día.
  // Ventana móvil y no día natural, por lo mismo que en los avisos: un techo que
  // se reinicia a medianoche deja pasar diez en veinte minutos.
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const recent = mustReadList(
    await db
      .from('actions')
      .select('id')
      .eq('origin_kind', 'email_thread')
      .gte('created_at', since)
      .limit(MAX_PROPOSALS_PER_DAY + 1),
    'las propuestas de correo de las últimas 24 horas',
  ) as Array<{ id: string }>;
  const budget = MAX_PROPOSALS_PER_DAY - recent.length;
  if (budget <= 0) return 0;

  const candidates = planReplyProposals({
    threads: documents,
    mailbox: state.emailAddress,
    alreadyProposed,
    budget,
  });

  let count = 0;
  for (const candidate of candidates) {
    try {
      const draft = await draftReply(candidate, { authorName });
      // Sin borrador no hay propuesta. Un texto genérico enseñaría a la gente a
      // aprobar sin leer, que es lo único que esta función no puede permitirse.
      if (!draft) continue;

      const result = await proposeAction(db, {
        userId,
        agentId,
        kind: 'reply_to_client',
        toolId: 'gmail.send_message',
        // La respuesta sale del MISMO buzón en el que llegó el hilo. Se fija por id
        // de cuenta y no por «la principal», que puede cambiar entre que se propone
        // y que alguien aprueba; si la cuenta se desconecta, enviar falla en vez de
        // salir por otro buzón.
        payload: {
          to: [candidate.to],
          subject: draft.subject,
          body: draft.body,
          ...(state.integrationId ? { account: state.integrationId } : {}),
        },
        originKind: 'email_thread',
        originId: candidate.thread.threadId,
        rationale: draft.rationale,
      });
      if (result.outcome === 'proposed') count += 1;
    } catch (err) {
      // Un hilo malo no puede costarle a la persona los otros cuatro.
      logger.warn('gmail-sweep: no se pudo proponer una respuesta', {
        organizationId,
        thread: candidate.thread.threadId,
        error: (err as Error).message,
      });
    }
  }
  return count;
}

/** La cuenta principal de Google de cada persona (sólo las que tienen marca). */
async function primaryAccounts(
  db: ReturnType<typeof getSupabaseServiceClient>,
  userIds: string[],
): Promise<Map<string, string>> {
  const unique = [...new Set(userIds)];
  const out = new Map<string, string>();
  if (unique.length === 0) return out;
  const { data, error } = await db
    .from('integrations')
    .select('id, user_id')
    .eq('provider', 'google')
    .eq('is_primary', true)
    .in('user_id', unique);
  if (error) throw new Error(`No se pudieron leer las cuentas principales: ${error.message}`);
  for (const r of (data ?? []) as Array<{ id: string; user_id: string }>) out.set(r.user_id, r.id);
  return out;
}

/** De estas personas, las que ya tienen un barrido activo de su principal (o de una fila sin cuenta). */
async function usersWithPrimarySweep(
  db: ReturnType<typeof getSupabaseServiceClient>,
  userIds: string[],
): Promise<Set<string>> {
  const out = new Set<string>();
  if (userIds.length === 0) return out;
  const { data, error } = await db
    .from('gmail_sync_state')
    .select('user_id, integration_id')
    .eq('paused', false)
    .in('user_id', userIds);
  if (error) throw new Error(`No se pudieron leer los barridos activos: ${error.message}`);
  const rows = (data ?? []) as Array<{ user_id: string; integration_id: string | null }>;
  const primaryByUser = await primaryAccounts(
    db,
    rows.map((r) => r.user_id),
  );
  for (const r of rows) {
    if (intakeFlag({ userId: r.user_id, integrationId: r.integration_id }, primaryByUser)) {
      out.add(r.user_id);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Compatibilidad durante la transición: si no hay worker, enqueueJob cae a
// Inngest. Por eso el cron Y la autocontinuación deben estar registrados aquí.
// ---------------------------------------------------------------------------

export const gmailSweepDispatch = inngest.createFunction(
  { id: 'gmail-sweep-dispatch', concurrency: { limit: 1 }, retries: 1 },
  [{ cron: GMAIL_SWEEP_CRON }, { event: 'gmail/sweep' }],
  (ctx) => gmailSweepDispatchJob(ctx as unknown as JobContext),
);

export const gmailSweepUser = inngest.createFunction(
  { id: 'gmail-sweep-user', concurrency: { limit: 5 }, retries: 2 },
  { event: 'gmail/sweep.user' },
  (ctx) => gmailSweepUserJob(ctx as unknown as JobContext),
);

export const gmailBackfillUser = inngest.createFunction(
  { id: 'gmail-backfill-user', concurrency: { limit: 3 }, retries: 2 },
  { event: 'gmail/backfill.user' },
  (ctx) => gmailBackfillUserJob(ctx as unknown as JobContext),
);

async function defaultAgentId(organizationId: string): Promise<string | null> {
  const db = getOrgScopedClient(organizationId);
  const named = mustRead(
    await db.from('agents').select('id').eq('slug', 'cortex').maybeSingle(),
    'el agente Cortex del espacio de trabajo',
  ) as { id: string } | null;
  if (named?.id) return named.id;
  const fallback = mustRead(
    await db.from('agents').select('id').limit(1).maybeSingle(),
    'algún agente del espacio de trabajo',
  ) as { id: string } | null;
  return fallback?.id ?? null;
}

/**
 * El único aviso que manda este trabajo.
 *
 * Pide algo de la persona (volver a conectar su cuenta) y no hay ninguna otra
 * pantalla que se lo vaya a contar — las dos condiciones que, según
 * `notifications/producers.ts`, hacen que un aviso esté justificado.
 */
async function notifyLostAccess(
  organizationId: string,
  userId: string,
  integrationId?: string,
): Promise<void> {
  const db = getOrgScopedClient(organizationId);
  const state = await getSyncState(db, userId, integrationId).catch(() => null);
  await noteMailboxLearningStopped(db, { userId, mailbox: state?.emailAddress ?? null });
}

/**
 * DE QUÉ HAY QUE ENTERARSE AHORA.
 *
 * Todo lo que decide QUÉ está en `mail/alerts.ts`, que es una función pura y se
 * puede auditar sin levantar un buzón. Aquí vive lo que esa función no puede
 * saber: quién quiere que le interrumpan, a qué horas, cuántas veces ya se le
 * interrumpió hoy, y qué dominios son de un cliente.
 *
 * NUNCA LANZA. Un aviso que no sale es un aviso que no sale; lo archivado —la
 * parte irrecuperable— ya está guardado antes de llegar aquí, y perderlo por un
 * fallo del directorio de clientes sería cambiar una molestia por una pérdida.
 */
async function alertForMailbox(
  organizationId: string,
  userId: string,
  documents: ArchivedThread[],
  integrationId?: string,
): Promise<number> {
  if (documents.length === 0) return 0;

  try {
    const db = getOrgScopedClient(organizationId);

    if (!(await readMailPolicy(db, userId)).alerts) return 0;
    const prefs = await loadDigestPreferences(db, userId);
    if (!prefs.mailAlertsEnabled || prefs.mailAlertsMaxPerDay <= 0) return 0;
    // Fuera de la franja el correo no se pierde: se archivó igual y sale en el
    // resumen. Lo único que no pasa es que suene a las tres de la mañana.
    if (!withinQuietHours(new Date(), prefs.timezone, prefs.mailAlertsFrom, prefs.mailAlertsTo)) {
      return 0;
    }

    const state = await getSyncState(db, userId, integrationId);
    if (!state?.emailAddress || state.paused) return 0;

    // Ventana móvil de 24 horas y no día natural: un techo que se reinicia a
    // medianoche permite cinco a las 23:50 y cinco a las 00:10.
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const [recent, everAlerted, domains, commitments] = await Promise.all([
      db
        .from('mail_alerts')
        .select('id')
        .eq('user_id', userId)
        .gte('notified_at', since)
        .limit(prefs.mailAlertsMaxPerDay + 1),
      // Sin ventana: un hilo interrumpe UNA vez, no una vez al día.
      db
        .from('mail_alerts')
        .select('thread_id')
        .eq('user_id', userId)
        .limit(5000),
      db.from('client_domains').select('domain, clients(name)').limit(2000),
      db
        .from('commitments')
        .select('title, counterparty, due_on, state')
        .in('state', ['due_soon', 'overdue'])
        .limit(500),
    ]);

    // Una lectura que falla aquí NO se lee como vacía: creer que nadie ha sido
    // avisado nunca es exactamente cómo se vuelve a avisar de todo.
    if (recent.error || everAlerted.error) return 0;

    const budget = prefs.mailAlertsMaxPerDay - (recent.data?.length ?? 0);
    if (budget <= 0) return 0;

    const alreadyAlerted = new Set(
      ((everAlerted.data ?? []) as Array<{ thread_id: string }>).map((r) => r.thread_id),
    );

    // El directorio de clientes y los compromisos SÍ pueden faltar sin que pase
    // nada: sin ellos quedan las razones más anchas, no ninguna.
    const clientsByDomain = new Map<string, string>();
    for (const row of (domains.data ?? []) as Array<{
      domain: string;
      clients: { name: string } | { name: string }[] | null;
    }>) {
      const client = Array.isArray(row.clients) ? row.clients[0] : row.clients;
      const name = client?.name?.trim();
      if (row.domain && name) clientsByDomain.set(row.domain.toLowerCase(), name);
    }

    const commitmentsByClient = new Map<string, { title: string; dueLabel: string }>();
    for (const row of (commitments.data ?? []) as Array<{
      title: string;
      counterparty: string | null;
      due_on: string;
      state: string;
    }>) {
      const who = row.counterparty?.trim().toLowerCase();
      if (!who) continue;
      // El primero gana: la consulta no ordena, y de dos compromisos con el
      // mismo cliente cualquiera de los dos justifica igual la interrupción.
      if (commitmentsByClient.has(who)) continue;
      commitmentsByClient.set(who, {
        title: row.title,
        dueLabel: row.state === 'overdue' ? `vencido el ${row.due_on}` : `para el ${row.due_on}`,
      });
    }

    const alerts = planMailAlerts({
      threads: documents,
      mailbox: state.emailAddress,
      alreadyAlerted,
      clientsByDomain,
      commitmentsByClient,
      budget,
    });

    let sent = 0;
    for (const alert of alerts) {
      // La fila del libro PRIMERO. Si se escribiera después y el aviso saliera,
      // un fallo aquí dejaría un hilo que puede volver a interrumpir mañana; al
      // revés, lo peor que pasa es un hilo que no interrumpió nunca — que es el
      // lado bueno de equivocarse cuando lo que está en juego es molestar.
      const { error } = await db.from('mail_alerts').insert({
        user_id: userId,
        provider: 'gmail',
        thread_id: alert.thread.threadId,
        reason: alert.reason,
        detail: alert.detail,
        subject: alert.thread.subject,
      });
      // El índice único es la carrera perdida entre dos barridos solapados: si
      // otro ya lo anotó, ya lo avisó.
      if (error) continue;

      await noteMailWorthSeeing(db, {
        userId,
        threadId: alert.thread.threadId,
        subject: alert.thread.subject,
        from: alert.thread.lastFrom ?? alert.from,
        detail: alert.detail,
        permalink: `${GMAIL_PERMALINK_PREFIX}${alert.thread.threadId}`,
      });
      sent += 1;
    }

    return sent;
  } catch (err) {
    logger.warn('gmail-sweep: no se pudo decidir de qué avisar', {
      organizationId,
      userId,
      error: (err as Error).message,
    });
    return 0;
  }
}
