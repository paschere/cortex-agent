import { buildToolContext } from '@/lib/agent';
import {
  ASK_CHOICE_DESCRIPTION,
  ASK_CHOICE_TOOL_ID,
  ASK_CHOICE_TOOL_NAME,
  AskChoiceSchema,
  askChoiceResult,
} from '@/lib/ask-choice';
import { READ_ONLY_MESSAGE } from '@/lib/billing/billing-shape';
import { type BrainSource, collectBrainSources } from '@/lib/brain-sources-shape';
import { loadTurnAttachments, renderTurnAttachmentBlock } from '@/lib/chat-attachments';
import { humanChatError } from '@/lib/chat-error';
import { CITATION_RULE } from '@/lib/citations';
import { createProposalGuard } from '@/lib/confirmation-dedupe';
import { isControlHandoffMessage } from '@/lib/confirmation-notes';
import {
  RETRY_NOTE,
  followOnBlock,
  isContinuationMessage,
  isRetryMessage,
} from '@/lib/continue-intent';
import { firstRealRequest, looksBadTitle, titleFromText } from '@/lib/conversation-title';
import { generateConversationTitle } from '@/lib/conversation-title-gen';
import { EVENT_ERRAND_ADVANCE } from '@/lib/errands/contract';
import { querySheet, tableQuerySchema } from '@/lib/feed/table-query';
import { enqueueJobs } from '@/lib/jobs';
import { loadHaikuHistory } from '@/lib/model-experiment-store';
import { clipFragment, ragQueryFor } from '@/lib/rag-query';
import {
  POINT_AT_DESCRIPTION,
  POINT_AT_TOOL_ID,
  POINT_AT_TOOL_NAME,
  PointAtSchema,
  ScreenGlanceSchema,
  attachScreenFrame,
  glanceTokens,
  pointAtResult,
  screenBlock,
} from '@/lib/screen-glance';
import { requireSession } from '@/lib/session';
import { sanitizeHistory } from '@/lib/strip-empty-messages';
import { getOrgScopedClient } from '@/lib/supabase/service';
import {
  FOLLOW_THROUGH_BLOCK,
  LEARNING_BLOCK,
  LIVE_BROWSING_BLOCK,
  LIVE_MEETING_BLOCK,
  PLAN_BLOCK,
  REFUSAL_BLOCK,
  RESEARCH_BLOCK,
  buildSystemPrompt,
} from '@/lib/system-prompt';
import { deniedToolPatterns, isToolDenied } from '@/lib/tool-access';
import { createToolCallRepair } from '@/lib/tool-call-repair';
import {
  DISPATCH_TOOL_NAME,
  INVALID_ARGS_MARK,
  brokenJsonMessage,
  mergeDispatchArgs,
  resolveDispatch,
  withInvalidArgsRedirect,
  withNoSuchToolRedirect,
} from '@/lib/tool-dispatch';
import { TOOL_PROGRESS_TYPE, createProgressThrottle } from '@/lib/tool-progress';
import { modelToolContent } from '@/lib/tool-result-cap';
import { createTurnBudget, hardMarginMs, runWithinBudget, turnLimitMs } from '@/lib/turn-budget';
import { continuationNudge, maxStepsFor, shouldContinue } from '@/lib/turn-continuation';
import { buildTurnMessages } from '@/lib/turn-messages';
import {
  type MergeTarget,
  createTurnPersister,
  guardTurnStream,
  turnOutcome,
} from '@/lib/turn-persist';
import {
  INTERRUPTION_NOTES,
  TurnTranscript,
  digestToolWork,
  formatNote,
  isInterruptedContent,
  withoutNotes,
} from '@/lib/turn-transcript';
import {
  FALLBACK_MODEL,
  type ModelObserver,
  chatModel,
  decideTurnModel,
  needsHistory,
  parseHaikuShare,
} from '@cortex/agent-tools';
import {
  type AnyTool,
  CUSTOM_TOOL_FAMILY,
  type EnabledExternalServer,
  type ExternalServerRow,
  type RetrievalObservation,
  TurnClock,
  TurnContextRecorder,
  callExternalTool,
  checkMeter,
  combineStickySelection,
  customToolDef,
  enabledModules,
  familiesFrom,
  fetchEnabledCustomTools,
  fetchEnabledExternalTools,
  filterTools,
  fragmentKey,
  hasOverrides,
  isRefused,
  kbSearch,
  listVisibleSpaces,
  loadOverrides,
  loadStickyToolIds,
  readWorkspacePlan,
  runTool,
  saveStickyToolIds,
  selectToolsForTurn,
  toolAllowedByModules,
  toolErrorDetail,
  toolErrorMessage,
  toolIdAllowed,
} from '@cortex/agent-tools';
import { loadAgent } from '@cortex/agents';
import { ConfirmationRequiredError, logger } from '@cortex/core';
import {
  type CoreMessage,
  type CoreTool,
  createDataStreamResponse,
  formatDataStreamPart,
  jsonSchema,
  streamText,
  tool,
} from 'ai';
import { type NextRequest, NextResponse, after } from 'next/server';
import { z } from 'zod';

export const runtime = 'nodejs';
// 800 s es el techo de Vercel Pro con Fluid Compute. El turno NO usa todo: su
// propio presupuesto (lib/turn-budget.ts) deja de empezar herramientas al 70 %
// y corta limpio antes del límite, para que guardar lo producido quepa siempre.
// Si cambia, cambia también CHAT_MAX_DURATION_S (Next exige aquí un literal).
/**
 * Lo que el modelo lee cuando una herramienta quedó PROPUESTA y no ejecutada.
 * El 2026-10-19 escribió «Ya quedó: convertí dolis_usados…» con la tarjeta
 * todavía sin aprobar: este texto va en el resultado mismo para que no pueda
 * leerlo como hecho.
 */
const PENDING_APPROVAL_NOTE =
  'PROPUESTA pendiente: la persona todavía no la aprobó y NO se ejecutó. No digas «listo» ni «ya quedó»; di que dejaste la propuesta para que la apruebe y espera su respuesta antes de seguir con lo que depende de ella.';

export const maxDuration = 800;

/**
 * How many Brain Knowledge fragments get pasted above the question when nobody
 * has said otherwise. Unchanged from the number this route has always used; it
 * is a named constant now only because a conversation may override it.
 */
const DEFAULT_FRAGMENTS = 3;

// La regla de cuándo buscar y con qué texto vive en lib/rag-query.ts.

/**
 * A tool the model may be offered this turn, in the one shape
 * `selectToolsForTurn` needs to rank it. `ref` carries whatever the executor
 * needs afterwards, so the selection result can be turned straight back into
 * AI SDK tools without a second lookup.
 *
 * Built-in and external MCP tools are ranked TOGETHER and in one list. That is
 * the fix: they used to be two paths, and the external one had no scoping at
 * all because there was no regex anyone could write for a server a user
 * connected five minutes ago.
 */
type Candidate =
  | { id: string; family: string; description: string; kind: 'registry'; ref: AnyTool }
  | {
      id: string;
      family: string;
      description: string;
      kind: 'external';
      ref: {
        server: EnabledExternalServer['server'];
        entry: EnabledExternalServer['tools'][number];
      };
    };

const MessageSchema = z.object({
  role: z.enum(['user', 'assistant', 'system']),
  content: z.string(),
});

const Body = z.object({
  agentSlug: z.string().default('cortex'),
  conversationId: z.string().uuid().optional(),
  messages: z.array(MessageSchema).min(1),
  /**
   * "Contéstame sólo con lo de aduanas."
   *
   * A NARROWING AND ONLY A NARROWING. It reaches Brain Knowledge through
   * `ToolContext.kbSpaceIds`, which `kb_search_scoped` INTERSECTS with the
   * spaces this person can already see — so a forged id here buys nothing, and
   * an id for somebody else's personal space contributes exactly zero rows. The
   * ids are re-checked against `listVisibleSpaces` below anyway, so that a
   * stale one fails visibly instead of quietly narrowing retrieval to nothing.
   *
   * Absent means unchanged: a request without this field produces the same turn
   * it produced before the field existed. See components/chat/MemoryScope.tsx.
   */
  spaceIds: z.array(z.string().uuid()).max(32).optional(),
  /**
   * ONE FRAME of the tab this person is sharing, taken at the instant they
   * pressed send. See components/chat/ScreenView.tsx and migration 0092.
   *
   * It rides on the request and dies with it: nothing below writes it anywhere,
   * and the only trace a screen question leaves is a timestamp and a token
   * count on the user's message row.
   *
   * Absent means unchanged — a request without this field produces byte for
   * byte the turn it produced before the field existed.
   */
  screen: ScreenGlanceSchema.optional(),
});

/**
 * Lo que el envoltorio de POST necesita saber para no dejar un turno mudo: en
 * cuanto la pregunta de la persona queda guardada, el turno ES nuestro y debe
 * terminar con una respuesta del asistente guardada, salga como salga.
 */
interface TurnGuard {
  db: ReturnType<typeof getOrgScopedClient> | null;
  conversationId: string | null;
  /** `after()` ya está registrado: él guarda la respuesta (o el error). */
  afterOwnsPersistence: boolean;
}

export async function POST(req: NextRequest) {
  const guard: TurnGuard = { db: null, conversationId: null, afterOwnsPersistence: false };
  try {
    return await handleChat(req, guard);
  } catch (err) {
    // Sin conversación todavía no hay turno (sesión, cuerpo inválido…): se deja
    // propagar tal cual, incluidas las redirecciones de Next.
    if (!guard.db || !guard.conversationId) throw err;
    const message = err instanceof Error ? err.message : String(err);
    logger.error(
      {
        conversationId: guard.conversationId,
        reason: 'exception-before-stream',
        message: message.slice(0, 4000),
        name: err instanceof Error ? err.name : undefined,
        stack: err instanceof Error ? err.stack?.slice(0, 4000) : undefined,
      },
      'chat stream error',
    );
    if (!guard.afterOwnsPersistence) {
      try {
        await guard.db.from('messages').insert({
          conversation_id: guard.conversationId,
          role: 'assistant',
          content: formatNote(INTERRUPTION_NOTES.error),
        });
      } catch (persistErr) {
        logger.error(
          {
            conversationId: guard.conversationId,
            message: persistErr instanceof Error ? persistErr.message : String(persistErr),
          },
          'chat: could not persist the failure message',
        );
      }
    }
    return new Response(humanChatError(message), {
      status: 500,
      headers: { 'X-Conversation-Id': guard.conversationId, 'Content-Type': 'text/plain' },
    });
  }
}

async function handleChat(req: NextRequest, guard: TurnGuard) {
  // The clock starts before anything else happens, including the session
  // lookup, because the person's wait started before that too. Constructing it
  // is one `performance.now()`; it holds no handle to anything and writes
  // nothing until the answer has already been delivered. See
  // packages/agent-tools/src/latency.
  const started = performance.now();
  // El mismo instante en el reloj de pared, para el presupuesto del turno.
  const startedWall = Date.now();

  const user = await requireSession();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const parsed = Body.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  }

  const { agentSlug, messages } = parsed.data;

  const db = getOrgScopedClient(user.organization.id);

  // THE GATE, AND WHERE IT IS.
  //
  // Here — before the conversation row, before the user's message is persisted,
  // and a long way before the model is called. That position IS the policy: a
  // turn that has started always finishes, because there is no point after this
  // one at which the plan is consulted again. Nothing can truncate an answer
  // somebody is already reading.
  //
  // It only ever refuses the START of a new turn, and only once the plan's limit
  // AND its courtesy margin are both spent. Crossing the limit mid-conversation
  // puts a banner on the screen and keeps answering; see the long note in
  // packages/agent-tools/src/billing/plans.ts.
  //
  // Nothing is persisted on the refusal path, so a refused turn costs the person
  // nothing and is not metered — the meter counts answers, and there was none.
  const answers = await checkMeter(db, 'answers');
  // Solo lectura por cobro (0187): la prueba terminó o el plan está sin pagar.
  // Otro mensaje que el del cupo, porque la salida es otra: pagar, no ampliar.
  if (isRefused(answers) && answers.blockedBy === 'billing') {
    return NextResponse.json(
      { error: READ_ONLY_MESSAGE, reason: 'billing_read_only', meter: 'answers' },
      { status: 402 },
    );
  }
  if (isRefused(answers)) {
    const { plan } = await readWorkspacePlan(db);
    return NextResponse.json(
      {
        error:
          `Se acabaron las respuestas de tu plan ${plan.name} en este mes: ` +
          `${answers.used} de ${answers.limit}` +
          (answers.perSeat !== null
            ? ` (${answers.perSeat} por persona × ${answers.seats} personas)`
            : '') +
          ', con el margen de cortesía ya incluido. ' +
          'Todo lo que ya está adentro se sigue guardando y se sigue consultando. ' +
          'Para que Cortex vuelva a responder, amplía el plan o suma a quien falte, ' +
          'en Plan y consumo.',
        reason: 'plan_limit',
        meter: 'answers',
      },
      { status: 402 },
    );
  }

  // Load agent from DB (gets UUID + system prompt stored in DB)
  let agent: Awaited<ReturnType<typeof loadAgent>>;
  try {
    agent = await loadAgent(db, agentSlug);
  } catch {
    return NextResponse.json({ error: `Agent '${agentSlug}' not found` }, { status: 404 });
  }

  // Resolve or create conversation
  let conversationId = parsed.data.conversationId;
  if (conversationId) {
    // A founder may read corporate transcripts, but never continue somebody
    // else's chat as if they were its author. The tenant handle is not enough:
    // ownership is a separate boundary inside the company.
    const { data: owned, error: ownershipError } = await db
      .from('conversations')
      .select('id,agent_id')
      .eq('id', conversationId)
      .eq('user_id', user.id)
      .single();
    if (ownershipError || !owned || owned.agent_id !== agent.id) {
      return NextResponse.json(
        { error: 'Esta conversación no está disponible para continuarla.' },
        { status: 403 },
      );
    }
  }
  const lastUserMessage = [...messages].reverse().find((m) => m.role === 'user');

  if (!conversationId) {
    const title = titleFromText(
      firstRealRequest(messages) ?? lastUserMessage?.content ?? 'Conversación nueva',
      60,
    );
    const { data: conv, error: convErr } = await db
      .from('conversations')
      .insert({
        user_id: user.id,
        agent_id: agent.id,
        surface: 'web',
        title,
      })
      .select('id')
      .single();
    if (convErr || !conv) {
      return NextResponse.json({ error: 'Failed to create conversation' }, { status: 500 });
    }
    conversationId = conv.id as string;
  }

  // Persist the user's last message
  const glance = parsed.data.screen;
  guard.db = db;
  guard.conversationId = conversationId;
  if (lastUserMessage) {
    await db.from('messages').insert({
      conversation_id: conversationId,
      role: 'user',
      content: lastUserMessage.content,
      // The whole footprint of a screen question: when it was looked at and
      // what the looking cost. Never the picture — see migration 0092. Written
      // on the same insert the message was already making, so a glance adds no
      // round-trip to the turn.
      ...(glance
        ? {
            screen_glance_at: glance.takenAt,
            screen_glance_tokens: glanceTokens(glance.width, glance.height),
          }
        : {}),
    });
  }

  // EL EXPERIMENTO DE MODELOS (0236). Una fracción estable de las conversaciones
  // (CHAT_HAIKU_SHARE, 15 % por defecto) corre en Haiku 5.5 y el resto en
  // Sonnet 5.5; el brazo se decide por el id de la conversación, no por turno,
  // porque el caché de prompts es por modelo. Una conversación de Haiku que ya
  // falló dos herramientas o recibió un refusal sigue en Sonnet 5.5. Sólo las
  // conversaciones de Haiku pagan la consulta del historial.
  const haikuShare = parseHaikuShare(process.env.CHAT_HAIKU_SHARE);
  const experimentInput = {
    conversationId,
    configuredModel: agent.defaultModel,
    haikuShare,
  };
  const turnModel = decideTurnModel({
    ...experimentInput,
    history: needsHistory(experimentInput) ? await loadHaikuHistory(db, conversationId) : null,
  });
  // El modelo con el que corre el turno; cambia una sola vez, a Sonnet, si
  // Haiku se niega a mitad (ver la reserva más abajo).
  let turnModelId = turnModel.model;
  let refusalSeen = false;

  // What this turn handed the model, written down as it is assembled and saved
  // once the answer has already been delivered. Accumulating is pure assignment
  // — no I/O, nothing awaited — so nothing here is on the path of the reply.
  // See packages/agent-tools/src/turn-context.
  const recorder = new TurnContextRecorder({
    organizationId: user.organization.id,
    conversationId,
    userId: user.id,
    agentId: agent.id,
    model: turnModel.model,
    logger,
  });
  // How long this turn takes, and where the time goes. Same contract as the
  // recorder above and for the same reason: it accumulates in memory and writes
  // one row from `onFinish`, so measuring how slow the product is can never be
  // the thing that makes it slow. `started` was taken on the first line of the
  // handler — everything up to here is the person's wait too.
  const clock = new TurnClock({
    organizationId: user.organization.id,
    conversationId,
    userId: user.id,
    agentId: agent.id,
    model: turnModel.model,
    surface: 'web',
    startedAt: started,
    logger,
  });
  clock.setExperiment(turnModel.arm, turnModel.fellBack);
  // Session, plan check, agent row, conversation row, the user's message. All
  // of it before a single decision about the answer has been made.
  clock.setup();
  // Load stable prompt context alongside retrieval and tool selection. Handle rejection
  // immediately so a later early return cannot leave an unhandled promise.
  const promptPending = clock
    .span(
      'prompt',
      buildSystemPrompt({
        organizationId: user.organization.id,
        userId: user.id,
        basePrompt: agent.systemPrompt,
      }),
    )
    .then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );

  // The retrieval as it really came back, near-misses included. It can only be
  // taken from inside the search that ran: kb.search drops everything below the
  // floor before returning, and running a second search later would answer a
  // different question with today's thresholds. See ToolContext.onRetrieval.
  let retrievalSeen: RetrievalObservation | null = null;

  const ctx = buildToolContext({
    organizationId: user.organization.id,
    userId: user.id,
    agentId: agent.id,
    conversationId,
    onRetrieval: (observation) => {
      retrievalSeen = observation;
    },
  });

  // RAG prepend: kb.search top 3 (conditional). Qué se busca y cuándo lo
  // decide `ragQueryFor`: preguntas cortas incluidas, completadas con lo que la
  // persona dijo justo antes. Skipped entirely while the KB has no indexed
  // chunks — saves an embedding round-trip per message on fresh workspaces.
  const ragDecision = ragQueryFor(messages);
  const ragQuery = ragDecision.run ? ragDecision.query : '';
  let ragBlock = '';
  /**
   * Los documentos que se pegaron encima de esta pregunta, para escribirlos con
   * la respuesta y poder decir en pantalla de dónde salió.
   *
   * Se llena en el mismo sitio donde se arma `ragBlock` y por el mismo criterio:
   * lo que de verdad vio el modelo, no lo que la búsqueda puntuó. Ver
   * `lib/brain-sources-shape.ts` y la migración 0105.
   */
  let ragSources: BrainSource[] = [];
  // "Does this workspace know anything yet?" — counted on kb_documents rather
  // than kb_chunks. Two reasons, and the second is the real one: chunks have no
  // organization_id (they inherit it from their document, see migration 0064
  // § 12), so a count across every chunk in the install used to make a brand-new
  // company run retrieval because SOMEBODY ELSE had uploaded a file.
  //
  // The per-conversation adjustments ride along with the count that was already
  // being awaited here. Concurrent on purpose: it is one indexed lookup by
  // primary key and it hides entirely behind a query the turn was making
  // anyway, so the knobs cost the chat no wall-clock at all. `loadOverrides`
  // never throws — a diagnostics setting that fails to load costs the default
  // behaviour, never the answer.
  const requestedSpaceIds =
    parsed.data.spaceIds && parsed.data.spaceIds.length > 0 ? parsed.data.spaceIds : null;

  const [{ count: chunkCount }, overrides, visibleSpaces] = await Promise.all([
    db.from('kb_documents').select('id', { count: 'exact', head: true }),
    loadOverrides(db, conversationId),
    // Only when the person asked for a filter, and folded in here so it costs
    // the turn no wall-clock: it hides entirely behind two queries the turn was
    // already making. Needed for two things — checking the ids are real, and
    // getting the NAMES, which is what the model is told below.
    requestedSpaceIds ? listVisibleSpaces(db, user.id).catch(() => []) : Promise.resolve([]),
  ]);

  // ---------------------------------------------------------------------------
  // WHICH SPACES THIS TURN MAY RETRIEVE FROM
  //
  // Two sources say so and they are the same storage: the composer's filter,
  // which arrives on the request because a brand-new chat has no row to read
  // from yet, and `turn_context_settings.space_ids`, which is where that filter
  // is written down the moment a conversation exists (and what the diagnostics
  // panel at /conversations/[id] edits). The request wins when it is present,
  // because it is the more recent gesture by definition.
  //
  // THE ONE CASE WORTH ARGUING: every id sent is unknown — the space was
  // deleted, or shared out from under this person. The choice is between
  // retrieving NOTHING and dropping the filter. Nothing is the worse failure by
  // a distance: the assistant would answer "no hay nada sobre eso" forever,
  // truthfully, about a full brain, with no way for anybody to find out why. So
  // an entirely stale filter is dropped, and the strip in the composer is
  // rebuilt from the visible set on the next load, which is where it disappears
  // from the screen too.
  // ---------------------------------------------------------------------------
  const allowedSpaces = requestedSpaceIds
    ? visibleSpaces.filter((s) => requestedSpaceIds.includes(s.id))
    : [];
  const scopeSpaceIds =
    allowedSpaces.length > 0 ? allowedSpaces.map((s) => s.id) : overrides.spaceIds;
  const scopeNames = allowedSpaces.map((s) => s.name);

  // "Was this turn answered under an adjustment?" — the flag the capture uses
  // to mark a turn that did not behave like the default. A filter chosen in the
  // composer counts even on the very first turn, before there is a row to store
  // it in, or the one turn that is hardest to explain later would be the one
  // that looks untouched.
  recorder.adjusted(hasOverrides(overrides) || scopeNames.length > 0);

  /**
   * The filter, said out loud to the model.
   *
   * This is the part that stops the feature from being a trap. A person who
   * narrowed to "Aduanas" on Monday and asks about payroll on Thursday must not
   * read "la empresa no tiene nada sobre eso" — that sentence is false, they
   * cannot tell it is false, and it is how somebody concludes the brain is
   * empty and stops using it. Naming the spaces and demanding the distinction
   * puts the true sentence in the only place they are certainly looking: the
   * answer itself.
   *
   * It is a section of its own rather than part of the retrieved context so it
   * is there even on turns where retrieval never ran — a short question is
   * exactly as capable of coming back empty.
   */
  const scopeBlock =
    scopeNames.length > 0
      ? '<memory-scope>\n' +
        `La persona limitó Brain Knowledge a: ${scopeNames.join(', ')}.\n` +
        'No busques ni cites nada fuera de esos espacios. Si la respuesta no está ahí, ' +
        'dilo exactamente así: que buscaste SÓLO en esos espacios y que puede quitar el ' +
        'filtro para buscar en todo. Nunca digas que la empresa no tiene información ' +
        'sobre el tema, porque no lo sabes: sólo miraste una parte.\n' +
        '</memory-scope>'
      : '';

  // Spread conditionally because `undefined` means "no restriction" while `[]`
  // would mean "no space at all" — see ToolContext.kbSpaceIds. With no filter
  // this is `ctx` itself, so nothing about an ordinary turn changes.
  const scopedCtx = scopeSpaceIds ? { ...ctx, kbSpaceIds: scopeSpaceIds } : ctx;
  const fragmentLimit = overrides.fragmentLimit ?? DEFAULT_FRAGMENTS;
  if ((chunkCount ?? 0) === 0) {
    recorder.retrievalSkipped('Todavía no hay nada indexado en Brain Knowledge.', fragmentLimit);
  } else if (fragmentLimit === 0) {
    recorder.retrievalSkipped(
      'Alguien puso en cero los fragmentos para esta conversación.',
      fragmentLimit,
    );
  } else if (!ragDecision.run) {
    recorder.retrievalSkipped(
      ragDecision.reason === 'control'
        ? 'El mensaje era un aviso de una tarjeta, no una pregunta.'
        : 'El mensaje era un saludo o un acuse de recibo, así que no valía la pena buscar.',
      fragmentLimit,
    );
  }
  // ---------------------------------------------------------------------------
  // THE TWO EMBEDDINGS, SIDE BY SIDE
  //
  // Retrieval and the semantic tool ranking each spend one round-trip to Voyage,
  // and neither reads a thing the other produces. They ran one after the other
  // because that is the order they were written in, and measured over real
  // turns that cost 496 ms + 247 ms of an 840 ms prelude (p50) — a quarter of a
  // second of pure waiting, on the part of the turn that happens before anything
  // at all is on the screen.
  //
  // Started here, awaited together below. Nothing inside either block changed:
  // same calls, same order within each, same values handed to the recorder. What
  // changed is only that the second no longer waits for the first. The stage
  // offsets in `turn_latencies.stages` are what proves it stayed that way — two
  // stages that begin at the same `at` really ran at once, and a future edit that
  // quietly re-serialises them will show up there.
  //
  // The transcript read joins them: it is pure I/O, it depends on neither, and
  // it was costing its 9 ms in a queue behind both.
  // ---------------------------------------------------------------------------
  const closeRetrieval = clock.open('retrieval');
  const retrieving = (async (): Promise<string> => {
    if ((chunkCount ?? 0) > 0 && fragmentLimit > 0 && ragDecision.run) {
      // The relevance cut used to live here, as `score >= 0.65` on the blended
      // rank — a number that could not be interpreted and that, measured against
      // a real corpus, never got there at all: semantic matching alone tops out
      // around 0.49, so this block was discarding every correct result it was
      // ever handed. kb.search now applies the cut on cosine similarity, where a
      // threshold means something, and reports what it concluded in `coverage`.
      // See packages/agent-tools/src/kb/relevance.ts for the measurement.
      const ragOut = ragQuery
        ? await runTool(
            kbSearch,
            { query: ragQuery, limit: fragmentLimit },
            // The same narrowed context the tools get, so the fragments pasted
            // above the question and anything `kb.search` fetches mid-turn come
            // from the same set of spaces. They used to differ: the filter
            // reached the prepend and not the tool, so a model that decided to
            // look something up quietly searched the whole brain and cited a
            // space the person had excluded.
            scopedCtx,
          ).catch(() => null)
        : null;

      if (ragOut && ragOut.coverage === 'nothing') {
        // The empty case is now stated instead of skipped. An absent <context>
        // block is indistinguishable from "RAG did not run", so the model used to
        // answer from nothing with no idea it was doing so; being told, in words,
        // that the brain holds nothing on the subject is what lets it say so.
        //
        // Dicho AL MODELO, no a la persona: en producción el modelo abría
        // respuestas con «en Brain Knowledge no hay nada sobre esto» ante
        // preguntas que nunca fueron sobre la empresa — ruido que además suena
        // a excusa. Saberlo cambia CÓMO responde; anunciarlo no aporta nada.
        ragBlock = `<context>\n${ragOut.summary}\nNota para ti: no le anuncies esta búsqueda interna a la persona ni digas que «no hay nada guardado» — salvo que su pregunta fuera explícitamente sobre la memoria de la empresa, simplemente responde por el mejor camino.\n</context>`;
      } else if (ragOut && ragOut.hits.length > 0) {
        ragBlock =
          '<context>\n' +
          `${ragOut.summary}\n\n` +
          ragOut.hits
            .map(
              (h, i) =>
                // A chunk of a recording is located by its offset, not by a chunk
                // number, and its text already opens with the speaker — so this
                // reads "[12:34] Ana: …" and can be quoted straight back. The age
                // and the "coincidencia débil" marker travel with the citation
                // because they change what it is worth: a rate from a year ago is
                // a different claim from the same rate quoted last week.
                `[^${i + 1}] ${h.documentTitle} ${h.spokenAt ? `at ${h.spokenAt}` : `chunk ${h.chunkIndex}`}` +
                `${h.age ? ` · ${h.age}` : ''}${h.relevance === 'weak' ? ' · coincidencia débil' : ''}:\n` +
                `${h.spokenAt ? `[${h.spokenAt}] ` : ''}${clipFragment(h.content)}`,
            )
            .join('\n\n') +
          (ragOut.conflicts && ragOut.conflicts.length > 0
            ? `\n\n${ragOut.conflicts.map((c) => `⚠ CONFLICTO: ${c.note}`).join('\n')}`
            : '') +
          // La regla que pide USAR los números de arriba. Vivía en ninguna
          // parte: este bloque lleva numerando los fragmentos desde siempre y
          // nada se lo pedía al modelo ni los dibujaba en pantalla — la
          // numeración se mandaba al vacío y se pagaba en tokens. Va aquí,
          // pegada a los números que describe y sólo en la rama que los
          // produce, en lugar de en el prompt del agente: el argumento entero
          // está en `CITATION_RULE`, en lib/citations.ts.
          `\n\n${CITATION_RULE}` +
          '\n</context>';

        // Sólo en esta rama, y ésa es la decisión. `coverage === 'nothing'`
        // también escribe un bloque —para que el modelo SEPA que no hay nada y
        // pueda decirlo— pero ahí no se leyó ningún documento, así que no hay
        // ninguna procedencia que enseñar. Un chip de procedencia vacío
        // devalúa todos los reales; lo dice `docs/design-system.md` y es la
        // misma regla, aplicada aquí.
        ragSources = collectBrainSources(ragOut.hits);
      }

      // Written down from the block that was just built, not from the scores.
      // `ragOut.hits` IS what got pasted above the question — anything the floor
      // dropped never appears in it — so this set is the ground truth for which
      // fragments the model really saw, and `retrievalSeen` supplies the ones it
      // did not. Neither is re-derived: see ToolContext.onRetrieval.
      if (retrievalSeen) {
        const prepended = new Set(
          ragBlock && ragOut ? ragOut.hits.map((h) => fragmentKey(h.documentId, h.chunkIndex)) : [],
        );
        recorder.retrieved(retrievalSeen, prepended);
      } else if (!ragOut) {
        recorder.retrievalSkipped(
          'La búsqueda en Brain Knowledge falló en este turno.',
          fragmentLimit,
        );
      }
    }
    return ragBlock;
  })().finally(closeRetrieval);

  const recentText = messages
    .filter((m) => m.role === 'user')
    .slice(-4)
    .map((m) => m.content)
    .join('\n');

  // The permissions, the connected servers, the workspace's own tools and the
  // ranking that chooses between them are one stage: everything the turn does to
  // work out which tools the model is offered. Runs beside retrieval — see the
  // note above the two of them.
  const closeSelection = clock.open('selection');
  const selecting = (async () => {
    // Team tool permissions are a deny-list layered on the agent's tools:
    // anything blocked by ANY of the user's teams never reaches the model. Run
    // alongside the external-MCP fetch — neither depends on the other, and both
    // have to finish before anything can be ranked.
    //
    // Per-user MCP failures must never break the turn, so that fetch is
    // best-effort.
    const [deniedPatterns, externalServers, customRows, stickyIds, modulesOn] = await Promise.all([
      deniedToolPatterns(db, user.id),
      fetchEnabledExternalTools(db, user.id).catch(() => []),
      fetchEnabledCustomTools(db).catch(() => []),
      // Lo ya ofrecido en esta conversación, para que la lista de este turno
      // conserve el prefijo de los anteriores — ver el combine más abajo y la
      // cabecera de tool-selection/sticky.ts. Nunca lanza; fallar aquí cuesta
      // una reescritura de caché, no el turno.
      loadStickyToolIds(db, conversationId),
      // Los módulos que esta empresa prendió (0186): lo de un módulo apagado no
      // se ofrece. Una lectura, recordada para el resto del turno (runTool la
      // vuelve a pedir y no paga otra). Nunca lanza: cae al estado por defecto.
      enabledModules(db),
    ]);

    const registryCandidates: Candidate[] = filterTools(agent.allowedTools)
      .filter((t) => deniedPatterns.length === 0 || !isToolDenied(t.id, deniedPatterns))
      .filter((t) => toolAllowedByModules(t.id, modulesOn))
      .map((t) => ({
        id: t.id,
        family: t.id.split('.')[0] ?? t.id,
        description: t.description,
        kind: 'registry' as const,
        ref: t,
      }));

    // The workspace's own tools (migration 0067). They are `kind: 'registry'`
    // candidates on purpose: a custom tool IS an ordinary ToolDef by the time it
    // gets here, so it takes the same execute path below and therefore the same
    // runTool guarantees — audit, confirmation, rate limit, risk classification.
    // The only thing that differs is where the definition came from.
    //
    // They pass through the identical access gates: the agent's grant patterns
    // (`toolIdAllowed`, the same matcher `filterTools` uses on the registry) and
    // the team deny-list. A tool a company wrote for itself is not exempt from
    // the permissions that company configured.
    //
    // One family for all of them, not one per tool. Ranking promotes whole
    // families (see tool-selection/rank.ts), and one custom tool proving relevant
    // pulling in the handful of others costs a few declarations — while a family
    // per tool would compete for the six situational slots against gmail, kb and
    // the rest, and start pushing real families out on vague requests.
    const customCandidates: Candidate[] = customRows
      .map((row) => customToolDef(row))
      .filter(
        (t) =>
          toolIdAllowed(agent.allowedTools, t.id) &&
          (deniedPatterns.length === 0 || !isToolDenied(t.id, deniedPatterns)),
      )
      .map((t) => ({
        id: t.id,
        family: CUSTOM_TOOL_FAMILY,
        description: t.description,
        kind: 'registry' as const,
        ref: t as AnyTool,
      }));

    const externalCandidates: Candidate[] = externalServers.flatMap(({ server, tools }) =>
      tools.map((entry) => ({
        // Namespaced by server so two servers exposing `search` stay distinct,
        // and stable across turns so the stored vector keeps matching.
        id: `mcp:${server.id}:${entry.tool_name}`,
        // One connected server is one family: its tools were designed to be used
        // together, exactly like `hubspot` was.
        family: `mcp:${server.id}`,
        description: entry.tool_description ?? '',
        kind: 'external' as const,
        ref: { server, entry },
      })),
    );

    // Semantic scoping. This replaced a hand-written regex per family, which was
    // wrong the moment anyone shipped a family or connected an MCP server without
    // editing this file — see packages/agent-tools/src/tool-selection. Everything
    // it can fail on (Voyage, the vector table, an unindexed tool) degrades to
    // sending MORE tools, never fewer.
    const allCandidates = [...registryCandidates, ...customCandidates, ...externalCandidates];
    const selection = await selectToolsForTurn({
      db,
      tools: allCandidates,
      query: recentText,
      // Lo que la conversación ya usó: si trabajó sobre apps/tablas/vistas,
      // el turno trae el paquete completo aunque la frase sea «sigue».
      contextFamilies: stickyIds.map((id) => id.split('.')[0] ?? id),
    });
    return { selection, allCandidates, stickyIds };
  })().finally(closeSelection);

  // The transcript. Fired alongside the two above and joined with them: it
  // reads a table neither of them touches and was previously queued behind both.
  const closeHistory = clock.open('history');
  const loadingHistory = (async () => {
    if (!conversationId) return null;
    try {
      const { data, error } = await db
        .from('messages')
        .select('id, role, content')
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: false })
        .limit(20);
      if (error) {
        // Mismo respaldo que el catch: el turno sigue con los mensajes del cliente.
        logger.warn({ conversationId, err: error.message }, 'chat history unreadable');
        return null;
      }
      return data;
    } catch {
      // non-fatal, use client messages
      return null;
    }
  })().finally(closeHistory);

  // Files attached to this conversation that the person chose NOT to remember
  // (migration 0088). Joined with the three above rather than awaited on its
  // own: it is one indexed lookup by conversation_id, it depends on nothing,
  // and run here it costs the prelude no wall-clock at all. It never throws —
  // see lib/chat-attachments.ts.
  const loadingAttachments = loadTurnAttachments(db, conversationId, user.id);

  const [ragBlockResolved, { selection, allCandidates, stickyIds }, dbMessages, turnAttachments] =
    await Promise.all([retrieving, selecting, loadingHistory, loadingAttachments]);
  // EL TRABAJO A MEDIAS DEL TURNO ANTERIOR. Si la última respuesta guardada se
  // cortó (tiempo, error, la función murió), sus herramientas ya corrieron: se
  // le pega al modelo un resumen de sus resultados para que «sigue» continúe
  // en vez de repetirlas. Una consulta más, sólo en ese caso.
  const historyRows = (dbMessages ?? []) as { id?: string; role: string; content: string }[];
  const lastAssistantRow = historyRows.find((r) => r.role === 'assistant');
  let resumeDigest: { content: string; digest: string } | null = null;
  if (lastAssistantRow?.id && isInterruptedContent(lastAssistantRow.content)) {
    try {
      const { data: row, error } = await db
        .from('messages')
        .select('parts')
        .eq('id', lastAssistantRow.id)
        .single();
      // Sin resumen el turno sigue (igual que el catch); el fallo queda anotado.
      if (error) logger.warn({ conversationId, err: error.message }, 'resume digest unreadable');
      const digest = digestToolWork((row as { parts?: unknown } | null)?.parts);
      if (digest) resumeDigest = { content: lastAssistantRow.content, digest };
    } catch {
      // Sin resumen el turno sigue: el modelo sólo verá el texto.
    }
  }

  // Taken from the resolved value rather than left to the closure's assignment,
  // so the block is provably finished before anything downstream reads it.
  ragBlock = ragBlockResolved;
  // The background embed of any tool this turn found unindexed (a new MCP
  // server, a description edited this deploy). Handed to `after()` so the
  // platform keeps the instance alive until the row is written, instead of
  // freezing a fire-and-forget promise once the stream ends. It never rejects.
  after(() => selection.indexing);
  const attachmentBlock = renderTurnAttachmentBlock(turnAttachments);

  // A conversation may withhold a whole family. Applied AFTER ranking rather
  // than by removing candidates before it, so the capture can still show what
  // the muted family would have scored — "you turned this off and it was the
  // best match" is the thing somebody needs to see to undo the decision. It
  // only ever removes: nothing here can offer a tool the agent's grants and the
  // team deny-list did not already allow.
  const mutedFamilies = new Set(overrides.mutedFamilies);
  const dropMuted = (list: Candidate[]) =>
    mutedFamilies.size === 0 ? list : list.filter((t) => !mutedFamilies.has(t.family));

  // ESTABILIZAR ANTES DE DECLARAR. El caché de prompts de Anthropic es un
  // prefijo y las herramientas se serializan antes del system prompt, así que
  // una lista que cambia entre turnos de la misma conversación invalida el
  // prefijo entero y convierte cada turno en una ESCRITURA al 125 % en vez de
  // una lectura al 10 % — que es exactamente lo que medía turn_latencies. La
  // selección semántica sigue decidiendo QUÉ entra; esto sólo decide DÓNDE va:
  // lo ya ofrecido conserva su posición y lo nuevo se agrega al final. Política
  // completa (tope, congelación, cola transitoria) en la cabecera de
  // packages/agent-tools/src/tool-selection/sticky.ts.
  //
  // Los candidatos van filtrados por mute igual que la selección: una familia
  // silenciada a mitad de conversación deja de materializarse aunque esté en la
  // lista persistida (y recupera su posición si la des-silencian).
  const sticky = combineStickySelection({
    previousIds: stickyIds,
    offered: dropMuted(selection.tools),
    candidates: dropMuted(allCandidates),
    // Las familias sin indexar duran un turno por diseño (el backfill las hace
    // rankeables al siguiente), así que viajan en la cola y no quedan pegadas.
    transientFamilies: new Set(selection.unrankedFamilies),
    // Un turno en el que la selección no midió nada manda el catálogo entero;
    // ofrecerlo sí, persistirlo no — congelaría el presupuesto sin criterio.
    freeze: selection.reason === 'no-query' || selection.reason === 'embedding-unavailable',
  });
  const selectedTools = sticky.tools;
  if (sticky.changed) {
    // Sin await: la respuesta no depende de esta escritura, y perderla cuesta
    // una reescritura de caché en el próximo turno, no el turno.
    void saveStickyToolIds(db, { conversationId, userId: user.id, ids: sticky.persistIds });
  }
  logger.debug('chat tool selection', {
    reason: selection.reason,
    offered: selectedTools.length,
    of: allCandidates.length,
    families: selection.selectedFamilies,
    unranked: selection.unrankedFamilies,
  });

  // The ranking as it happened. It cannot be recovered afterwards even in
  // principle — the query vector is not kept and a tool's vector is re-embedded
  // the moment somebody edits its description — so it is written down here or
  // it is lost. `offered` is read off the declarations actually built, below,
  // rather than from this list, so the record is of what the model saw.
  recorder.toolOffer({
    reason: selection.reason,
    candidates: allCandidates.length,
    // The pointing tool is appended rather than ranked: it is declared below on
    // turns that carry a frame and on no others, so it never went through the
    // selection this record is otherwise about. It is in the list all the same,
    // because this column is what somebody reads to find out what the model was
    // holding when it answered, and a tool missing from it is a tool nobody can
    // account for later.
    offered: [
      ...selectedTools.map((t) => t.id),
      ...(glance ? [POINT_AT_TOOL_ID] : []),
      // Por el mismo motivo que la de señalar: esta columna es lo que alguien
      // lee para saber qué tenía el modelo en la mano cuando contestó, y una
      // herramienta que falta de ella es una herramienta de la que nadie puede
      // dar cuenta después.
      ASK_CHOICE_TOOL_ID,
    ],
    families: familiesFrom({
      scores: selection.familyScores,
      alwaysFamilies: selection.alwaysFamilies,
      selected: selection.selectedFamilies,
      unranked: selection.unrankedFamilies,
      muted: overrides.mutedFamilies,
    }),
  });

  // EL PRESUPUESTO DEL TURNO. Medido desde la primera línea del handler. Pasado
  // el 70 % ninguna herramienta empieza (devuelve «sin tiempo» y el modelo
  // cierra con un resumen); antes del límite la señal corta el turno limpio y
  // lo producido se guarda. Ver lib/turn-budget.ts.
  const turnLimit = turnLimitMs();
  const budget = createTurnBudget({
    limitMs: turnLimit,
    startedAt: startedWall,
    parent: req.signal,
  });

  // Sumidero del avance de herramientas: el `dataStream` sólo existe dentro de
  // `createDataStreamResponse`, pero las herramientas se arman antes. Mientras no
  // haya stream (o ya se cerró) las líneas se descartan: son cosmética.
  const progressSink: { write: ((annotation: unknown) => void) | null } = { write: null };

  // Ejecuta una herramienta del registro con todas las garantías de `runTool`
  // (confirmación, políticas, auditoría). Lo usan la declaración directa y el
  // despachador `use_tool` de la red de seguridad.
  const grantedToolIds = dropMuted(allCandidates)
    .filter((c) => c.kind === 'registry')
    .map((c) => c.id);

  // Una propuesta idéntica (misma herramienta, misma entrada) por turno.
  const proposalGuard = createProposalGuard();

  const execRegistry = async (
    t: AnyTool,
    args: unknown,
    abortSignal: AbortSignal | undefined,
    toolCallId: string,
  ) => {
    const progress = createProgressThrottle((line) =>
      progressSink.write?.({ type: TOOL_PROGRESS_TYPE, toolCallId, line, at: Date.now() }),
    );
    // Counted and summed here; the per-tool breakdown already exists, one
    // row per call with its own latency, in `audit_events`. What that
    // table cannot say is how much of ONE TURN was spent in tools, because
    // it has no notion of a turn — so only the count and the sum are kept.
    // Con su propio tope (lib/turn-budget.ts): ninguna herramienta sola puede
    // quedarse con el turno, y pasado el 70 % ninguna empieza.
    return runWithinBudget(budget, t.id, abortSignal, async (signal) => {
      const toolStarted = performance.now();
      try {
        return await runTool(t, args, {
          ...scopedCtx,
          signal,
          onProgress: progress.push,
          // Cuánto le queda al turno: las herramientas que reparten trabajo
          // (research.parallel) paran de empezar piezas antes del corte duro.
          turnMsLeft: () => budget.msUntilHard(),
          // Lo que el agente tiene concedido este turno (sus permisos, ya filtrados).
          grantedToolIds,
        });
      } catch (err) {
        if (err instanceof ConfirmationRequiredError) {
          // La misma propuesta dos veces en un turno no crea una segunda tarjeta.
          if (proposalGuard.seen(t.id, err.input)) return proposalGuard.duplicate(t.id) as never;
          // Return a sentinel value the client can detect to show a confirmation prompt
          return {
            __requires_confirmation: true,
            toolId: t.id,
            input: err.input,
            message: PENDING_APPROVAL_NOTE,
          } as unknown as never;
        }
        // Never throw: a failed tool must not kill the turn. Return a
        // structured error so (a) the model can read it, explain it, and
        // keep going, and (b) the UI renders it as a failed tool card.
        //
        // The envelope is capped for the model; the whole failure — SQL
        // state, hint, stack — goes to the log, because the envelope is the
        // only trace a tool failure leaves and it is not enough to debug on.
        logger.error('tool failed', { tool: t.id, ...toolErrorDetail(err) });
        return {
          __error: true,
          tool: t.id,
          message: toolErrorMessage(err),
        } as unknown as never;
      } finally {
        // In `finally` so a tool that failed still counts. A turn that spent
        // eleven seconds discovering it had no Gmail scope spent them.
        clock.toolFinished(performance.now() - toolStarted);
        // Una línea de avance pendiente ya no dice nada: la herramienta terminó.
        progress.cancel();
      }
    });
  };

  const aiTools: Record<string, CoreTool> = {};
  for (const candidate of selectedTools) {
    if (candidate.kind === 'registry') {
      const t = candidate.ref;
      // AI SDK requires tool names matching ^[a-zA-Z0-9_-]+$ — replace dots with underscores
      aiTools[t.id.replaceAll('.', '_')] = tool({
        description: t.description,
        parameters: t.inputSchema,
        execute: (args, { abortSignal, toolCallId }) =>
          execRegistry(t, args, abortSignal, toolCallId),
        // Lo que LEE el modelo, con tope; la tarjeta recibe el resultado entero.
        experimental_toToolResultContent: modelToolContent,
      });
      continue;
    }

    const { server, entry } = candidate.ref;
    const prefix = 'mcp_' + server.id.replace(/-/g, '').slice(0, 16) + '_';
    const sdkName = (prefix + entry.tool_name).slice(0, 64);
    aiTools[sdkName] = tool({
      description: (entry.tool_description ?? '').slice(0, 500),
      experimental_toToolResultContent: modelToolContent,
      parameters: jsonSchema(
        (entry.input_schema_json ?? {
          type: 'object',
          properties: {},
        }) as Parameters<typeof jsonSchema>[0],
      ),
      execute: async (args, { abortSignal }) => {
        if (!server.trusted) {
          if (proposalGuard.seen(sdkName, args)) return proposalGuard.duplicate(sdkName) as never;
          return {
            __requires_confirmation: true,
            toolId: sdkName,
            input: args,
            message: PENDING_APPROVAL_NOTE,
          } as unknown as never;
        }
        // A connected MCP server is somebody else's network, and it is the most
        // likely source of a turn that hangs. Timed on the same footing as the
        // built-in tools so a slow server shows up in the same number.
        return runWithinBudget(budget, sdkName, abortSignal, async (signal) => {
          const toolStarted = performance.now();
          try {
            return await callExternalTool(
              server as unknown as ExternalServerRow,
              entry.tool_name,
              args,
              {
                userId: user.id,
                db,
                signal,
              },
            );
          } catch (err) {
            logger.error('external tool failed', {
              server: server.name,
              tool: entry.tool_name,
              ...toolErrorDetail(err),
            });
            return {
              __error: true,
              tool: `${server.name}/${entry.tool_name}`,
              message: toolErrorMessage(err),
            } as unknown as never;
          } finally {
            clock.toolFinished(performance.now() - toolStarted);
          }
        });
      },
    });
  }

  // Red de seguridad de la selección por turno: si el modelo llama una
  // herramienta que no vino declarada (NoSuchToolError), la llamada se redirige
  // aquí —ver lib/tool-dispatch.ts— y se ejecuta con `runTool` sólo si está
  // permitida para este agente/usuario (mismos filtros que la selección:
  // allowedTools, denegaciones, módulos y silenciadas). Si no, el modelo recibe
  // un error legible en vez de que se caiga el turno. Lo que se despacha queda
  // «pegajoso» para los siguientes turnos de la conversación.
  const dispatchAllowed = dropMuted(allCandidates);
  const dispatchStuck = new Set<string>();
  aiTools[DISPATCH_TOOL_NAME] = tool({
    description:
      'Llama CUALQUIER herramienta del catálogo, aunque no aparezca en tu lista: pasa su nombre exacto en `tool` y sus argumentos EXACTAMENTE como los recibe esa herramienta, en `args` (también valen al lado de `tool`). Se ejecuta con los mismos permisos y confirmaciones. Si necesitas una herramienta que no ves (leer o escribir filas de una tabla, cambiar una app, crear una vista…), NO digas que no tienes herramienta: llámala por aquí; si el nombre falla, pasa sólo la familia (p. ej. «trackers») y te devuelvo la lista.',
    experimental_toToolResultContent: modelToolContent,
    parameters: z
      .object({
        tool: z.string().min(1).max(120),
        args: z.union([z.record(z.unknown()), z.string()]).optional(),
      })
      .passthrough(),
    execute: async (raw, { abortSignal, toolCallId }) => {
      const requested = raw.tool;
      const args = mergeDispatchArgs(raw);
      // Argumentos rotos reenviados desde la reparación (tool-dispatch.ts).
      if (raw[INVALID_ARGS_MARK] === 'json') {
        return {
          __error: true,
          tool: requested,
          message: brokenJsonMessage(requested),
        } as unknown as never;
      }
      const resolved = resolveDispatch(requested, dispatchAllowed);
      if (!resolved.ok || resolved.candidate.kind !== 'registry') {
        return {
          __error: true,
          tool: requested,
          message: resolved.ok
            ? 'Las herramientas de servidores externos no se llaman por aquí.'
            : resolved.message,
        } as unknown as never;
      }
      const target = resolved.candidate.ref;
      if (!dispatchStuck.has(target.id)) {
        dispatchStuck.add(target.id);
        void saveStickyToolIds(db, {
          conversationId,
          userId: user.id,
          ids: [...new Set([...sticky.persistIds, ...dispatchStuck])],
        });
      }
      return execRegistry(target, args, abortSignal, toolCallId);
    },
  });

  // Read-only analysis of the owner's attached tables, including rows beyond
  // the prompt excerpt. No retrieval, persistence, or external execution.
  if (turnAttachments.some((a) => a.tables?.length)) {
    aiTools.feed_table_query = tool({
      description:
        'Read or calculate stored rows from a spreadsheet (Excel, CSV, Google Sheet) attached to this conversation, one tab at a time (sheet = exact tab name). Operations: rows (paged with offset/limit, optionally between startRow and endRow), count, sum, average, min, max; optional filter (equals, not_equals, contains, gt, gte, lt, lte) and groupBy (a column) to get totals per group. A partial capture is not the complete original spreadsheet. Column and row indices start at 1 (row 1 = header). Verify headers, units and duplicate warnings. Does not save anything to memory.',
      parameters: tableQuerySchema,
      experimental_toToolResultContent: modelToolContent,
      execute: async (input) => {
        const attachment = turnAttachments.find((a) => a.id === input.attachmentId);
        if (!attachment?.tables) return { error: 'La tabla no está adjunta a esta consulta.' };
        try {
          return {
            ...querySheet(attachment.tables, input),
            sourcePartial: attachment.sourcePartial === true,
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : 'No se pudo calcular.' };
        }
      },
    });
  }

  /**
   * SEÑALAR. Offered only when there is something to point at.
   *
   * The `if` is the design, not a guard. Every other tool in this map earned its
   * place through the ranker; this one is declared on exactly the turns that
   * carry a frame and withheld on every other, which is a decision the ranker
   * could not make — it ranks by what the question is ABOUT, and whether a
   * picture came is a property of the request. A model that cannot see a screen
   * cannot be tempted to draw a box on one.
   *
   * `execute` calls nothing and reaches nothing: it hands back the model's own
   * rectangles with the impossible ones removed, so the tool result that lands
   * on the client is already safe to paint. See lib/screen-glance.ts for why
   * this is a tool at all rather than a block of structured output, and
   * lib/screen-marks.ts for what "impossible" means here.
   *
   * It does NOT go through `runTool`, and it is the only entry in this map that
   * does not: there is no side effect to audit, no rate limit that means
   * anything on a pure function, and nothing to confirm. It also does not touch
   * `clock.toolFinished` — the arithmetic runs in microseconds, and counting it
   * as a tool call would put a zero into the median that measures how long real
   * tools take.
   */
  if (glance) {
    aiTools[POINT_AT_TOOL_NAME] = tool({
      description: POINT_AT_DESCRIPTION,
      parameters: PointAtSchema,
      execute: async (args) => pointAtResult(args),
    });
  }

  /**
   * PREGUNTAR. Declarada en todos los turnos de esta superficie, y en ninguna
   * otra parte.
   *
   * Se parece a la de señalar en todo salvo en la condición. Aquélla se ofrece
   * sólo cuando llegó un cuadro, porque no se puede señalar sobre nada; ésta se
   * ofrece siempre, porque cualquier turno puede toparse con una ambigüedad que
   * sólo una persona resuelve. Lo que comparten es lo importante: no pasan por
   * `runTool` —no hay efecto que auditar, ni límite de frecuencia que signifique
   * algo sobre una función pura, ni nada que confirmar—, no están en el
   * registro, y por tanto no las puede conceder un agente, levantarlas un
   * mandato ni ofrecerlas el rankeador.
   *
   * `preguntadas` ES EL LÍMITE DURO DE UNA POR TURNO, y vive aquí porque aquí es
   * donde existe la noción de turno. Un contador en el manejador de la
   * herramienta no podría distinguir dos preguntas del mismo turno de dos
   * preguntas de dos turnos seguidos, que son cosas distintas: la segunda es
   * legítima (la persona contestó y siguió apareciendo ambigüedad), la primera
   * es una tarjeta tapando a otra.
   *
   * NO CONFIRMA NADA Y NO PUEDE. Ver la cabecera entera de lib/ask-choice.ts: la
   * puerta de una herramienta peligrosa la sigue abriendo `ConfirmationRequired-
   * Error` y la política de riesgo, y elegir una opción sólo escribe un mensaje
   * de la persona en el hilo.
   */
  let preguntadas = 0;
  aiTools[ASK_CHOICE_TOOL_NAME] = tool({
    description: ASK_CHOICE_DESCRIPTION,
    parameters: AskChoiceSchema,
    execute: async (args) => askChoiceResult(args, { alreadyAsked: preguntadas++ > 0 }),
  });

  // Read far above, alongside retrieval and the tool ranking. Merged here, where
  // it always was — the merge is pure array work and belongs next to what uses
  // it, not next to the query that fetched the rows. Vive en `lib/turn-messages.ts`
  // para que se pueda probar: el fallo que arregla («the conversation must end
  // with a user message», en producción, al escribir) no lo habría cazado nada
  // desde dentro de esta ruta.
  let coreMessages: CoreMessage[] = buildTurnMessages(
    messages.map((m) => ({ role: m.role, content: m.content })),
    (dbMessages ?? null) as { role: string; content: string }[] | null,
  );
  if (resumeDigest) {
    // A la respuesta cortada, esté donde esté en el hilo; si el navegador la
    // tenía con otro texto, a la última respuesta antes de la pregunta.
    const target = withoutNotes(resumeDigest.content);
    const lastIndex = (match: (m: CoreMessage) => boolean) => {
      for (let i = coreMessages.length - 1; i >= 0; i--)
        if (match(coreMessages[i] as CoreMessage)) return i;
      return -1;
    };
    let at = lastIndex(
      (m) =>
        m.role === 'assistant' &&
        typeof m.content === 'string' &&
        withoutNotes(m.content) === target,
    );
    if (at < 0) at = lastIndex((m) => m.role === 'assistant');
    const msg = at >= 0 ? coreMessages[at] : undefined;
    if (msg && typeof msg.content === 'string') {
      coreMessages = [
        ...coreMessages.slice(0, at),
        { role: 'assistant', content: `${msg.content}\n\n${resumeDigest.digest}` },
        ...coreMessages.slice(at + 1),
      ];
    }
  }

  // Shared with Google Chat and MCP so a person's standing instructions cannot
  // apply on one surface and silently not on another. See lib/system-prompt.ts.
  //
  // SIN `sections` EN ESTA SUPERFICIE, Y ES A PROPÓSITO. Esos bloques (el
  // filtro de espacios, los fragmentos de Brain Knowledge, los adjuntos, la
  // nota de pantalla con su timestamp) cambian en cada turno, y el breakpoint
  // del caché de prompts se marca al FINAL del system (ver markCacheBreakpoint
  // en packages/agent-tools/src/model.ts): un byte volátil aquí invalidaba el
  // prefijo entero — tools incluidas — y cada turno pagaba una ESCRITURA de
  // caché al 125 % en vez de una lectura al 10 %. Ahora el system queda con lo
  // estable de la conversación (prompt del agente, ficha de la empresa,
  // memorias) y lo volátil viaja pegado al último mensaje, después del
  // breakpoint — ver `turnBlocks` más abajo.
  const promptResult = await promptPending;
  if (!promptResult.ok) throw promptResult.error;
  const { system, memories, memoryBlock, companyBlock } = promptResult.value;

  // Weigh the turn from the strings that were really concatenated — every one
  // of these is the exact text that went into the request, so `chars` is a
  // measurement and not a guess. (Tokens are derived from it and are labelled
  // as an estimate on screen; the provider's true count is recorded below.)
  //
  // The tool part is measured as the ids and descriptions the model reads. The
  // JSON envelope around them is not counted, because serialising every
  // parameter schema per turn is real work on the hot path for a number the
  // descriptions already dominate — a catalogue's descriptions run to hundreds
  // of characters each. The page says so rather than implying the breakdown is
  // the whole request.
  recorder.basePrompt(agent.systemPrompt);
  recorder.memory(memories.map((m) => ({ id: m.id, text: m.content })));
  // The live-tab block travels glued to the base prompt on every surface (see
  // LIVE_BROWSING_BLOCK in lib/system-prompt.ts), so it is weighed with the
  // instructions it extends — leaving it out would understate every turn by
  // exactly its length.
  // Los tres bloques-literal viajan pegados al prompt base (ver
  // buildSystemPrompt); pesarlos aquí evita subestimar cada turno por
  // exactamente su longitud. El de reuniones faltaba desde que se añadió.
  recorder.part(
    'instructions',
    `${agent.systemPrompt}\n\n${LIVE_BROWSING_BLOCK}\n\n${LIVE_MEETING_BLOCK}\n\n${REFUSAL_BLOCK}\n\n${FOLLOW_THROUGH_BLOCK}\n\n${LEARNING_BLOCK}\n\n${PLAN_BLOCK}\n\n${RESEARCH_BLOCK}`,
  );
  recorder.part('memory', memoryBlock);
  // Su propia etiqueta y no sumado a 'memory': lo escribe un admin una vez y lo
  // paga todo el mundo en cada turno, así que si un día pesa demasiado la
  // pantalla tiene que poder señalar la ficha de la empresa y no las memorias de
  // quien está mirando —que no puede podar lo que no es suyo—. Sin esta línea la
  // barra mentiría por exactamente la longitud del bloque.
  recorder.part('company', companyBlock);
  // The filter is weighed with the knowledge it filters, because that is the
  // string that really went in and this measurement is of characters sent, not
  // of features used.
  recorder.part('knowledge', scopeBlock ? `${scopeBlock}\n${ragBlock}` : ragBlock);
  recorder.part(
    'tools',
    [
      ...selectedTools.map((t) => `${t.id}: ${t.description}`),
      // Declared just above and not part of the ranking, so it has to be added
      // by hand or the weight of a screen turn is understated by the length of
      // its description. This measurement is of characters really sent.
      ...(glance ? [`${POINT_AT_TOOL_ID}: ${POINT_AT_DESCRIPTION}`] : []),
      // Se declara siempre, así que pesa siempre. Sin esta línea la barra
      // subestimaría todos los turnos por la longitud de su descripción.
      `${ASK_CHOICE_TOOL_ID}: ${ASK_CHOICE_DESCRIPTION}`,
    ].join('\n'),
  );
  // Split at the last message rather than by role, so the two parts are exactly
  // the array that was sent and cannot double-count a single character.
  recorder.part(
    'history',
    coreMessages
      .slice(0, -1)
      .map((m) => String(m.content))
      .join('\n'),
  );
  recorder.part('question', String(coreMessages[coreMessages.length - 1]?.content ?? ''));

  /**
   * The frame goes in LAST, after the turn has been weighed.
   *
   * Two reasons it is here and not up where `coreMessages` is built. The
   * measurement above counts CHARACTERS of text that really went in, and a
   * message whose content became an array of parts would have been stringified
   * into "[object Object]" — a made-up number in a table whose whole purpose is
   * that its numbers are measured. And putting it at the very end means the
   * image is the last thing added before the call, so nothing between here and
   * `streamText` can accidentally read a message shape it was not written for.
   *
   * It attaches to the LAST user message rather than to a message of its own:
   * the picture is part of the question, not a separate turn, and a model that
   * receives it as its own message has to guess which question it belongs to.
   */
  // LO VOLÁTIL DEL TURNO, DESPUÉS DEL BREAKPOINT. Estos bloques vivían en el
  // system prompt y cambiaban en cada turno (los fragmentos dependen de la
  // última pregunta; la nota de pantalla lleva un timestamp), así que rompían
  // el prefijo del caché por delante del breakpoint — ver la nota sobre
  // `buildSystemPrompt` arriba. Van encima de la pregunta, que es como los
  // describía este archivo desde siempre («pasted above the question»), y como
  // el historial del próximo turno se relee de la tabla `messages` — donde la
  // pregunta se guardó limpia, más arriba — no se acumulan turno tras turno.
  //
  // El bloque de adjuntos sigue deliberadamente separado de `ragBlock`: un
  // archivo efímero no debe parecer algo que vive en el cerebro, o la
  // respuesta cita un documento que nadie puede abrir. Ver lib/chat-attachments.ts.
  //
  // Después de pesar el turno (los `recorder.part` de arriba ya cuentan estos
  // bloques bajo 'knowledge' y compañía; sumarlos también a 'question' los
  // contaría dos veces) y antes del fotograma, que debe seguir siendo lo
  // último que se agrega.
  const turnBlocks = [
    scopeBlock,
    ragBlock,
    attachmentBlock,
    glance ? screenBlock(glance.takenAt) : '',
  ]
    .filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
    .join('\n\n');
  if (turnBlocks) {
    const last = coreMessages[coreMessages.length - 1];
    // `buildTurnMessages` garantiza que la conversación termina en mensaje de
    // usuario; el guard es por si esa garantía se moviera algún día.
    if (last && last.role === 'user' && typeof last.content === 'string') {
      coreMessages = [
        ...coreMessages.slice(0, -1),
        { ...last, content: `${turnBlocks}\n\n${last.content}` },
      ];
    }
  }
  // SEGUIR DESPUÉS DE UNA APROBACIÓN O DE UN «SIGUE». El mensaje de control
  // «Aprobé y …» no trae qué salió, y un «va» / «dale» / «continua» suelto no
  // dice qué hacer; sin esto el modelo respondía «no tengo contexto» o se
  // detenía a mitad del plan. Se pega sólo para el modelo: lo ejecutado, el
  // estado del plan y lo pendiente. Ver lib/continue-intent.ts y
  // lib/approved-results.ts.
  // «Intenta nuevamente»: datos frescos, no la respuesta de memoria.
  if (lastUserMessage && isRetryMessage(lastUserMessage.content)) {
    const last = coreMessages[coreMessages.length - 1];
    if (last && last.role === 'user' && typeof last.content === 'string')
      coreMessages = [
        ...coreMessages.slice(0, -1),
        { ...last, content: `${last.content}\n\n${RETRY_NOTE}` },
      ];
  }
  const followIsControl = Boolean(
    lastUserMessage && isControlHandoffMessage(lastUserMessage.content),
  );
  if (lastUserMessage && (followIsControl || isContinuationMessage(lastUserMessage.content))) {
    try {
      const { data: recentRows, error: recentError } = await db
        .from('messages')
        .select('content, tool_results')
        .eq('conversation_id', conversationId)
        .eq('role', 'assistant')
        .order('created_at', { ascending: false })
        .limit(6);
      if (recentError) throw recentError;
      const block = followOnBlock(lastUserMessage.content, recentRows ?? [], followIsControl);
      const last = coreMessages[coreMessages.length - 1];
      if (block && last && last.role === 'user' && typeof last.content === 'string') {
        coreMessages = [
          ...coreMessages.slice(0, -1),
          { ...last, content: `${last.content}\n\n${block}` },
        ];
      }
    } catch (err) {
      logger.warn(
        { conversationId, message: err instanceof Error ? err.message : String(err) },
        'chat: follow-on digest failed',
      );
    }
  }
  if (glance) coreMessages = attachScreenFrame(coreMessages, glance);
  // Un turno cortado puede haber dejado huellas que la API rechaza enteras
  // (texto vacío, llamadas sin resultado, resultados huérfanos): se reparan al
  // leer, cada vez. Ver lib/strip-empty-messages.ts.
  coreMessages = sanitizeHistory(coreMessages);

  // Everything before this line is Cortex's own work, and it is the only part
  // of the wait that can be shortened without touching the model or the answer.
  clock.handedToModel();

  // ---------------------------------------------------------------------------
  // EL TURNO, Y CÓMO PUEDE TERMINAR
  //
  //   completo      el modelo cerró solo → se guarda tal cual.
  //   por tiempo    nuestra señal cortó antes del límite de Vercel → la persona
  //                 ve lo producido con «escríbeme sigue», y eso se guarda.
  //   el cliente    cerró la pestaña o tocó detener → se guarda con su nota.
  //   error         del proveedor, del historial, de la red → se guarda lo
  //                 producido (si hubo algo) y la persona ve la frase humana.
  //   muerte        la plataforma mata la función → queda el último punto de
  //                 control (cada paso con herramientas), marcado «se cortó».
  //
  // Lo producido se anota en `transcript` desde los callbacks, que corren en
  // todos los casos — las promesas de `result` NO se resuelven si el stream
  // erra, y esperarlas colgaba `after()` hasta el timeout (ver
  // lib/turn-transcript.ts). Nunca se guarda un mensaje del asistente vacío.
  // ---------------------------------------------------------------------------
  const transcript = new TurnTranscript();
  const persister = createTurnPersister({
    writer: {
      insert: async (row) => {
        const { data, error } = await db
          .from('messages')
          .insert({ conversation_id: conversationId, role: 'assistant', ...row })
          .select('id')
          .single();
        return { id: (data?.id as string | undefined) ?? null, error: error?.message };
      },
      update: async (id, row) => {
        const { error } = await db.from('messages').update(row).eq('id', id);
        return { error: error?.message };
      },
    },
    extra: { brain_sources: ragSources.length > 0 ? ragSources : null },
    log: (message, detail) => logger.error(message, { conversationId, ...detail }),
  });
  const usageTotal = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  let finished = false;
  let errored = false;
  let lastFinishReason: string | undefined;
  let lastStepHadTools = false;
  let lastStepText = '';
  let stepsUsed = 0;
  const maxSteps = maxStepsFor(turnLimit);
  const CHAT_MAX_OUTPUT_TOKENS = 16_000;

  // Lo que la red le cuenta al turno: un refusal (Haiku 5.5 no trae reserva del
  // lado del servidor) y los reintentos internos. Sólo cuentan; la decisión es
  // de la ruta.
  const observeModel: ModelObserver = (event) => {
    if (event.type === 'refusal') {
      refusalSeen = true;
      clock.noteRefusal();
    } else {
      clock.noteRetry();
    }
  };

  // Cada reparación de argumentos de una herramienta es un reintento del turno.
  const countRepairs = <F extends (...args: never[]) => unknown>(repair: F): F =>
    ((...args: Parameters<F>) => {
      clock.noteRetry();
      return repair(...args);
    }) as F;

  const runModel = (messagesForRun: CoreMessage[], stepsForRun: number) =>
    streamText({
      model: chatModel(turnModelId, observeModel),
      system,
      messages: messagesForRun,
      tools: aiTools,
      toolChoice: 'auto',
      maxSteps: stepsForRun,
      // Sin esto el proveedor usa 4096 tokens por paso y una llamada grande
      // (`apps.design` con todas sus pantallas) se corta a mitad del JSON:
      // «Se me enredó una pregunta…» (visto el 2026-10-15).
      maxTokens: CHAT_MAX_OUTPUT_TOKENS,
      // Nuestra señal, no la de la petición: aborta si el cliente se va Y en el
      // corte duro del presupuesto, antes de que Vercel mate la función.
      abortSignal: budget.signal,
      // Argumentos rotos de una herramienta no tumban el turno: ver lib/tool-call-repair.ts.
      experimental_repairToolCall: countRepairs(
        withInvalidArgsRedirect(
          withNoSuchToolRedirect(createToolCallRepair({ signal: budget.signal, surface: 'chat' })),
        ),
      ),
      // The one measurement that has to happen mid-stream, because it is the only
      // moment that matters and it is over before `onFinish` runs. Reasoning
      // counts as visible: `sendReasoning` is on and the client draws it.
      onChunk: ({ chunk }) => {
        transcript.onChunk(chunk);
        if (chunk.type === 'text-delta') clock.visible('answer');
        else if (chunk.type === 'reasoning' || chunk.type === 'tool-call')
          clock.visible('reasoning');
      },
      // One round-trip finished. Recorded per step and not per turn because the
      // prompt cache works per request. Y es el punto de control: un paso que
      // ejecutó herramientas queda guardado antes de seguir.
      onStepFinish: ({ usage, providerMetadata, finishReason, text, toolCalls, toolResults }) => {
        clock.modelStep(usage, providerMetadata);
        // Herramientas que devolvieron `__error` (ver `execRegistry`): el dato que
        // decide si una conversación de Haiku sigue ahí.
        const failed = (toolResults ?? []).filter(
          (r) => (r as { result?: { __error?: unknown } } | undefined)?.result?.__error === true,
        ).length;
        if (failed > 0) clock.noteToolError(failed);
        stepsUsed++;
        lastFinishReason = finishReason;
        lastStepHadTools = toolCalls.length > 0;
        lastStepText = text;
        usageTotal.promptTokens += usage?.promptTokens || 0;
        usageTotal.completionTokens += usage?.completionTokens || 0;
        usageTotal.totalTokens += usage?.totalTokens || 0;
        if (transcript.onStepFinish()) persister.checkpoint(transcript.steps());
      },
      onFinish: () => {
        finished = true;
      },
      onError: ({ error }) => {
        errored = true;
        if (!budget.reason()) {
          logger.error(
            {
              message: (error instanceof Error ? error.message : String(error)).slice(0, 4000),
              name: error instanceof Error ? error.name : undefined,
            },
            'chat model stream error',
          );
        }
      },
    });

  /**
   * Último recurso: si tras todo lo anterior no hay fila del asistente, se
   * escribe la nota de error. Un turno sin respuesta guardada es lo que la
   * persona vive como «se quedó colgado».
   */
  const ensureAssistantRow = async (why: string) => {
    if (persister.id()) return;
    logger.error(
      { conversationId, reason: why, steps: stepsUsed },
      'chat: turn ended without a persisted assistant message',
    );
    try {
      await db.from('messages').insert({
        conversation_id: conversationId,
        role: 'assistant',
        content: formatNote(INTERRUPTION_NOTES.error),
      });
    } catch (err) {
      logger.error(
        { conversationId, message: err instanceof Error ? err.message : String(err) },
        'chat: could not persist the fallback assistant message',
      );
    }
  };

  // Se resuelve cuando el turno terminó DE CUALQUIER FORMA (ver `execute`).
  let markEnded: () => void = () => {};
  const ended = new Promise<void>((resolve) => {
    markEnded = resolve;
  });

  /**
   * LA RESPUESTA SE ESCRIBE DESPUÉS DE DEVOLVER EL STREAM.
   *
   * En Vercel la función puede terminar en cuanto cierra el HTTP aunque quede
   * una escritura pendiente. `after()` mantiene la invocación viva hasta que
   * este bloque termina — y ya no puede colgarse: espera a `ended`, con un
   * tope por si algo no avisara, nunca a las promesas de `result`.
   */
  after(async () => {
    try {
      let capTimer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        ended,
        new Promise<void>((resolve) => {
          capTimer = setTimeout(
            resolve,
            Math.max(budget.msUntilHard() + hardMarginMs(turnLimit) - 15_000, 1_000),
          );
        }),
      ]);
      clearTimeout(capTimer);
      const outcome = turnOutcome({ interrupted: budget.reason(), finished, errored });
      budget.dispose();
      if (outcome !== 'complete') {
        const detail = {
          conversationId,
          outcome,
          reason: budget.reason() ?? (errored ? 'model-or-stream-error' : 'not-finished'),
          elapsedMs: Date.now() - startedWall,
          steps: stepsUsed,
          producedAnything: transcript.steps().length > 0,
        };
        // Un corte nuestro (tiempo, cliente) es esperable; un error o un turno
        // que no cerró sin que nadie lo cortara, no: va como error con todo el contexto.
        if (outcome === 'error') logger.error(detail, 'chat: turn ended in error');
        else logger.warn('chat: turn interrupted', detail);
      }

      const steps = transcript.steps();
      const toolResults = steps.flatMap((s) => s.toolResults ?? []);
      clock.finished(usageTotal);

      const startedErrands = toolResults.flatMap((r) => {
        const call = r as { toolName?: string; result?: { errandId?: unknown } };
        if (call.toolName !== 'errands_start') return [];
        const id = call.result?.errandId;
        return typeof id === 'string' && id ? [id] : [];
      });
      if (startedErrands.length > 0) {
        await enqueueJobs(
          startedErrands.map((errandId) => ({
            name: EVENT_ERRAND_ADVANCE,
            data: {
              errandId,
              organizationId: user.organization.id,
              userId: user.id,
              because: 'created' as const,
            },
          })),
        );
      }

      const assistantMessageId = await persister.finalize(steps, outcome);
      if (!assistantMessageId) await ensureAssistantRow('finalize-returned-no-row');

      if (assistantMessageId) {
        const titleSource = firstRealRequest(messages);
        if (titleSource) {
          void (async () => {
            try {
              // Sólo se titula mientras el título siga siendo el provisional o uno malo:
              // un título renombrado a mano no se toca.
              const { data: current, error } = await db
                .from('conversations')
                .select('title')
                .eq('id', conversationId)
                .maybeSingle();
              // Título en segundo plano: si no se lee, se anota y no se toca (lo
              // mismo que el catch). Seguir sin leerlo podía pisar un título
              // puesto a mano.
              if (error) {
                logger.warn({ conversationId, err: error.message }, 'chat title read failed');
                return;
              }
              if (
                current &&
                !looksBadTitle(current.title as string | null) &&
                !(current.title as string).endsWith('…')
              ) {
                return;
              }
              const title = await generateConversationTitle(titleSource);
              await db.from('conversations').update({ title }).eq('id', conversationId);
            } catch {
              /* non-fatal */
            }
          })();
        }

        await db.from('audit_events').insert({
          user_id: user.id,
          agent_id: agent.id,
          conversation_id: conversationId,
          tool_id: '__agent_turn',
          input_hash: 'turn',
          status: outcome === 'complete' ? 'ok' : 'error',
          latency_ms: Math.round(performance.now() - started),
          metadata: {
            model: turnModelId,
            tokensIn: usageTotal.promptTokens,
            tokensOut: usageTotal.completionTokens,
            firstVisibleMs: clock.snapshot().firstVisibleMs,
            ...(outcome === 'complete' ? {} : { outcome }),
          },
        });
      }

      await Promise.all([
        recorder.save(db, {
          messageId: assistantMessageId,
          usage: {
            promptTokens: usageTotal.promptTokens,
            completionTokens: usageTotal.completionTokens,
          },
        }),
        clock.save(db, { messageId: assistantMessageId }),
      ]);
    } catch (err) {
      logger.error('chat: post-turn persistence failed', {
        conversationId,
        message: err instanceof Error ? err.message : String(err),
        stack: err instanceof Error ? err.stack?.slice(0, 2000) : undefined,
      });
      // Si lo de después de guardar falló pero la respuesta no quedó, que quede
      // al menos la explicación: nunca un turno sin mensaje del asistente.
      await ensureAssistantRow('post-turn-exception');
    }
  });
  guard.afterOwnsPersistence = true;

  return createDataStreamResponse({
    headers: { 'X-Conversation-Id': conversationId },
    execute: async (dataStream) => {
      // Anotaciones efímeras del mensaje: sólo viajan por este stream, y la
      // persistencia no las lee.
      progressSink.write = (annotation) => {
        try {
          dataStream.writeMessageAnnotation(
            annotation as Parameters<typeof dataStream.writeMessageAnnotation>[0],
          );
        } catch {
          // Stream ya cerrado: el avance es cosmético.
        }
      };
      // Un corte NUESTRO (tiempo, cliente) no se pinta como error: ver
      // guardTurnStream en lib/turn-persist.ts.
      const target = guardTurnStream(dataStream as unknown as MergeTarget, budget.reason);
      const mergeOptions = { sendReasoning: true } as const;
      try {
        // Send the model's reasoning to the client. Opus 5 thinks before it
        // writes, and on a turn that calls tools that thinking is the only
        // account of why it chose them.
        const first = runModel(coreMessages, maxSteps);
        // Sin el «finish» del mensaje: si hay continuación, sigue el mismo mensaje.
        first.mergeIntoDataStream(target as never, {
          ...mergeOptions,
          experimental_sendFinish: false,
        });
        await first.consumeStream();

        // UNA continuación automática cuando el turno terminó en una promesa o
        // sin pasos (lib/turn-continuation.ts). Sólo si el primer tramo terminó
        // bien y queda tiempo.
        const turnSteps = transcript.steps();
        const turnHadNoText = !turnSteps.some((st) => (st.text ?? '').trim().length > 0);
        const awaitingPerson = turnSteps.some((st) =>
          ((st.toolResults ?? []) as { toolName?: string; result?: unknown }[]).some((r) => {
            const res = r.result as Record<string, unknown> | null | undefined;
            return (
              r.toolName === ASK_CHOICE_TOOL_NAME ||
              Boolean(
                res &&
                  typeof res === 'object' &&
                  (res.__requires_confirmation || res.__confirmation_in_progress),
              )
            );
          }),
        );
        // RESERVA DE HAIKU 5.5. No tiene reserva del lado del servidor: ante un
        // refusal, el resto del turno (y de la conversación) va en Sonnet 5.5.
        const refusalRetry =
          refusalSeen && turnModelId !== FALLBACK_MODEL && !errored && !budget.reason();
        const kind =
          !refusalRetry && finished && !errored && !budget.reason()
            ? shouldContinue({
                turnHadNoText,
                awaitingPerson,
                lastStepText,
                lastStepHadTools,
                finishReason: lastFinishReason,
                stepsUsed,
                maxSteps,
                pastSoft: budget.pastSoft(),
                alreadyContinued: false,
              })
            : null;
        if (refusalRetry) {
          const response = await first.response;
          logger.warn(
            { conversationId, from: turnModelId },
            'chat: model refused, retrying on fallback',
          );
          turnModelId = FALLBACK_MODEL;
          clock.setModel(FALLBACK_MODEL);
          clock.noteRetry();
          finished = false;
          const carried = sanitizeHistory([
            ...coreMessages,
            ...(response.messages as CoreMessage[]),
            { role: 'user', content: continuationNudge('steps', lastStepText) },
          ]);
          const hasWork = (response.messages as CoreMessage[]).length > 0;
          const retry = runModel(
            hasWork ? carried : coreMessages,
            Math.max(maxSteps - stepsUsed, 4),
          );
          retry.mergeIntoDataStream(target as never, mergeOptions);
          await retry.consumeStream();
        } else if (kind) {
          const response = await first.response;
          logger.info('chat: auto-continuing turn', { conversationId, kind, stepsUsed });
          finished = false;
          const second = runModel(
            sanitizeHistory([
              ...coreMessages,
              ...(response.messages as CoreMessage[]),
              { role: 'user', content: continuationNudge(kind, lastStepText) },
            ]),
            kind === 'steps' ? 1 : Math.max(maxSteps - stepsUsed, 4),
          );
          second.mergeIntoDataStream(target as never, mergeOptions);
          await second.consumeStream();
        } else {
          dataStream.write(
            formatDataStreamPart('finish_message', {
              finishReason: (lastFinishReason ?? 'unknown') as 'stop',
              usage: {
                promptTokens: usageTotal.promptTokens,
                completionTokens: usageTotal.completionTokens,
              },
            }),
          );
        }
      } catch (err) {
        errored = true;
        throw err;
      } finally {
        markEnded();
      }
    },
    // An error part on the data stream makes useChat drop the assistant message
    // it was building. Surfacing the real reason turns a silent "An error
    // occurred." into something both the user and we can act on.
    onError: (error) => {
      const message = error instanceof Error ? error.message : String(error);
      // pino es (objeto, mensaje): con el orden al revés el detalle se perdía.
      logger.error(
        {
          message: message.slice(0, 4000),
          name: error instanceof Error ? error.name : undefined,
          stack: error instanceof Error ? error.stack?.slice(0, 4000) : undefined,
        },
        'chat stream error',
      );
      return humanChatError(message, { deadline: budget.reason() === 'deadline' });
    },
  });
}
