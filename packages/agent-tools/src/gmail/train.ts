import { z } from 'zod';
import { googleAccountParam } from '../google/account-param';
import { resolveOwnGoogleAccount } from '../google/own-account';
import { registerTool } from '../index';
import { withGoogleAccount } from '../integrations';
import { ensurePersonalSpace, resolveSpaceByName } from '../kb/spaces';
import { getSyncState, setPaused, startTraining } from './sync-state';
import { BACKFILL_WINDOWS, type BackfillWindow, fetchProfile } from './threads';

/** Compatibility tool name: the mailbox now consults, it never bulk-ingests into KB. */

const WINDOW_LABEL: Record<BackfillWindow, string> = {
  '1m': 'el último mes',
  '90d': 'los últimos 90 días',
  '6m': 'los últimos 6 meses',
  '12m': 'el último año',
};

export const gmailTrainBrain = registerTool({
  id: 'gmail.train_brain',
  description:
    'Activa la consulta automática del Gmail personal sin archivar hilos ni adjuntos en el cerebro. Usa las preferencias guardadas en /settings#correo: alcance, avisos, borradores y propuestas de aprendizaje. Toda propuesta requiere revisión humana antes de guardarse. No cambies estas preferencias implícitamente. stop pausa el seguimiento y conserva los registros existentes.',
  requiresConfirmation: true,
  inputSchema: z.object({
    window: z
      .enum(['1m', '90d', '6m', '12m'])
      .default('1m')
      .describe(
        'How far back to read: one month, 90 days, six months, or one year. One year is the maximum; one month is the default.',
      ),
    spaceName: z
      .string()
      .optional()
      .describe(
        'Legacy space parameter. Mail consultation does not write into this space; approved learnings choose a destination later.',
      ),
    stop: z
      .boolean()
      .default(false)
      .describe('Turn off the daily learning. Nothing already archived is deleted.'),
    account: googleAccountParam.describe(
      "Email of one of the user's OWN connected Google accounts to learn from (or stop learning from); omit for the main one. A company-shared account of another person is refused: learning from a mailbox is only for its owner.",
    ),
  }),
  outputSchema: z.object({
    state: z.enum(['started', 'restarted', 'stopped', 'not_connected']),
    note: z.string(),
    mailbox: z.string().nullable(),
    spaceName: z.string().nullable(),
    window: z.string().nullable(),
    windowDays: z.number().nullable(),
    queued: z.boolean(),
  }),
  requiredScopes: [
    { provider: 'google', scopes: ['https://www.googleapis.com/auth/gmail.readonly'], write: true },
  ],
  rateLimit: { perMinute: 3 },
  handler: async (input, baseCtx) => {
    // Aprender de un buzón es consentimiento de SU dueña: sólo cuentas propias.
    const own = await resolveOwnGoogleAccount(baseCtx, input.account);
    const ctx = withGoogleAccount(baseCtx, own?.id ?? input.account, { write: true });
    if (!own) {
      return {
        state: 'not_connected' as const,
        note: input.account
          ? `No tienes una cuenta de Google propia llamada "${input.account}". Sólo se aprende de cuentas que conectaste tú.`
          : 'No tienes una cuenta de Google propia conectada, así que no hay buzón del que aprender.',
        mailbox: null,
        spaceName: null,
        window: null,
        windowDays: null,
        queued: false,
      };
    }
    if (input.stop) {
      const existing = await getSyncState(ctx.db, ctx.userId, own.id);
      if (!existing) {
        return {
          state: 'not_connected' as const,
          note: 'No hay ningún buzón aprendiendo, así que no había nada que apagar.',
          mailbox: null,
          spaceName: null,
          window: null,
          windowDays: null,
          queued: false,
        };
      }
      await setPaused(ctx.db, existing.id, true, 'Apagado por su dueño.');
      return {
        state: 'stopped' as const,
        note: 'Listo: dejo de leer ese buzón. Lo que ya está en tu cerebro se queda — apagar no borra. Dime cuando quieras volver a encenderlo.',
        mailbox: existing.emailAddress,
        spaceName: null,
        window: null,
        windowDays: null,
        queued: false,
      };
    }

    const space = input.spaceName
      ? await resolveSpaceByName(ctx.db, ctx.userId, input.spaceName)
      : await ensurePersonalSpace(ctx.db, ctx.userId);
    if (!space) {
      return {
        state: 'not_connected' as const,
        note: `No encuentro un espacio llamado "${input.spaceName}" en el que puedas escribir. Déjalo en blanco y lo guardo en tu espacio privado, que es donde debe ir un buzón entero.`,
        mailbox: null,
        spaceName: null,
        window: null,
        windowDays: null,
        queued: false,
      };
    }

    // El puntero se toma AHORA, antes de bajar nada: ver `startTraining`.
    const profile = await fetchProfile(ctx);
    const previous = await getSyncState(ctx.db, ctx.userId, own.id);
    const window = (input.window ?? '1m') as BackfillWindow;

    await startTraining(ctx.db, {
      userId: ctx.userId,
      integrationId: own.id,
      emailAddress: profile.emailAddress,
      spaceId: space.id,
      window,
      historyId: profile.historyId,
    });

    const queued =
      (await ctx.enqueueJob?.('gmail/backfill.user', {
        userId: ctx.userId,
        organizationId: ctx.organizationId,
        integrationId: own.id,
      })) ?? false;

    return {
      state: previous ? ('restarted' as const) : ('started' as const),
      note: `Activo la consulta de ${profile.emailAddress} para ${WINDOW_LABEL[window]}, sin archivar correos ni adjuntos en el cerebro. Los avisos, borradores y aprendizajes propuestos dependen de tus preferencias en Ajustes. ${queued ? 'La consulta quedó en cola.' : 'No se pudo encolar ahora; vuelve a intentarlo.'}`,

      mailbox: profile.emailAddress,
      spaceName: space.name,
      window,
      windowDays: BACKFILL_WINDOWS[window],
      queued,
    };
  },
});

export const gmailTrainingStatus = registerTool({
  id: 'gmail.training_status',
  description:
    "How the caller's own mailbox learning is going: which mailbox, how much of the history has been read, whether the daily sweep is on, and the last error if there was one.",
  inputSchema: z.object({
    account: googleAccountParam.describe(
      "Email of one of the user's own connected Google accounts; omit for the main one",
    ),
  }),
  outputSchema: z.object({
    connected: z.boolean(),
    mailbox: z.string().nullable(),
    paused: z.boolean(),
    window: z.string().nullable(),
    threadsArchived: z.number(),
    historyDone: z.boolean(),
    lastSyncedAt: z.string().nullable(),
    lastError: z.string().nullable(),
    note: z.string(),
  }),
  rateLimit: { perMinute: 20 },
  handler: async (input, ctx) => {
    const own = input.account ? await resolveOwnGoogleAccount(ctx, input.account) : null;
    if (input.account && !own) {
      return {
        connected: false,
        mailbox: null,
        paused: false,
        window: null,
        threadsArchived: 0,
        historyDone: false,
        lastSyncedAt: null,
        lastError: null,
        note: `No tienes una cuenta de Google propia llamada "${input.account}".`,
      };
    }
    const state = await getSyncState(ctx.db, ctx.userId, own?.id);
    if (!state) {
      return {
        connected: false,
        mailbox: null,
        paused: false,
        window: null,
        threadsArchived: 0,
        historyDone: false,
        lastSyncedAt: null,
        lastError: null,
        note: input.account
          ? `Cortex no está aprendiendo del correo de ${input.account}. Es opcional: se enciende por cuenta, desde Integraciones.`
          : 'Todavía no hay revisión automática de Gmail. Puedes consultar en vivo o activarla desde Ajustes.',
      };
    }

    const done = Boolean(state.backfillDoneAt);
    const note = state.paused
      ? `Está apagado. ${state.lastError ?? 'Lo apagaste tú.'}`
      : done
        ? `Ya revisé ${WINDOW_LABEL[state.backfillWindow]} de ${state.emailAddress ?? 'tu buzón'} — ${state.backfillThreads} conversaciones — y reviso lo nuevo sin archivar correos en el cerebro.`
        : `Estoy revisando ${WINDOW_LABEL[state.backfillWindow]} de ${state.emailAddress ?? 'tu buzón'}: ${state.backfillThreads} conversaciones hasta ahora. Sigue en marcha.`;

    return {
      connected: true,
      mailbox: state.emailAddress,
      paused: state.paused,
      window: state.backfillWindow,
      threadsArchived: state.backfillThreads,
      historyDone: done,
      lastSyncedAt: state.lastSyncedAt,
      lastError: state.lastError,
      note,
    };
  },
});
