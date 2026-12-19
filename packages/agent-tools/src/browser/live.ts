import { z } from 'zod';
import { registerTool } from '../index';
import { isChromeSessionId } from './chrome/protocol';
import {
  chromeAct,
  chromeAskPerson,
  chromeClose,
  chromeOpen,
  chromeRead,
  chromeRequestSecret,
} from './chrome/tools';
import { type BrowserTransport, createHttpTransport } from './client';
import { type CredentialSummary, listCredentials, originOf, unlockForRun } from './credentials';
import { choosePageControl } from './jev-repair';
import {
  RaisedHands,
  STALL_ASK,
  STALL_ASK_REASON,
  StallTracker,
  challengeIn,
  isChallengeElement,
  stallMessage,
} from './live-guard';
import { forbiddenTargetReason } from './live-target';
import { browserActorKey, defaultBrowserProfile, getBrowserProfile, profileRef } from './profiles';
import { shotUrl } from './shot-ref';
import type { PageSnapshot, SnapshotEntry, Target } from './types';
import { parseVisit, recordVisit } from './visit';

/**
 * Navegación libre: Cortex al volante de una pestaña de verdad, con la persona
 * mirando en vivo desde el chat.
 *
 * ===========================================================================
 * QUÉ ES ESTO Y QUÉ NO ES
 * ===========================================================================
 * Los trámites (`browser.run_flow`) siguen siendo el camino normal: aprendidos
 * una vez, repetidos sin modelo, baratos. Esto es el OTRO camino — el sitio
 * que nadie ha enseñado, la diligencia de una sola vez, el «entra y mira qué
 * dice» — hecho como lo hace una persona: mirar la página, decidir un paso,
 * darlo, volver a mirar.
 *
 * Lo caro está declarado en reasoned.ts: una llamada de modelo por click.
 * Por eso este camino no reemplaza a los trámites; los alimenta. Un recorrido
 * que salió bien es exactamente lo que extract.ts sabe convertir en flow.
 *
 * ===========================================================================
 * LA PERSONA VE TODO, Y ESA ES LA GOBERNANZA
 * ===========================================================================
 * Abrir la pestaña pide confirmación — una vez, como enviar un correo. Desde
 * ahí cada acto pasa por `runTool` (auditado, con límite de frecuencia) y la
 * pestaña se pinta EN VIVO en el chat. Tres cosas solo pueden hacerse desde
 * esa tarjeta, nunca desde aquí:
 *
 *   * TOMAR EL VOLANTE. La persona conduce, el bot recibe 409 y espera.
 *     El bot puede PEDIR ayuda (`browser.ask_person`); tomar es de humanos.
 *   * ESCRIBIR UN SECRETO. `browser.request_secret` señala el campo y le pone
 *     nombre; el valor viaja del teclado de la persona a la página y el modelo
 *     no lo ve jamás — ni en el transcript, ni en un log, ni aquí.
 *   * DEVOLVER EL VOLANTE, que es lo que le dice al bot que siga.
 *
 * ===========================================================================
 * CÓMO SE SEÑALA UN ELEMENTO SIN PODER MENTIR
 * ===========================================================================
 * El modelo actúa por `ref` (e1, e2…) del último vistazo. Pero una ref es un
 * índice sobre una página que puede haber cambiado, así que actuar exige
 * también el `name` que el modelo leyó: la herramienta vuelve a mirar la
 * página, resuelve la ref contra ESA mirada fresca y comprueba que el nombre
 * coincida. Si no coincide, no actúa — devuelve la página como está ahora y
 * la frase «mira de nuevo». La misma tesis del gateway de OpenBot, con la
 * mecánica de snapshot.ts que ya teníamos: la política jamás decide sobre una
 * etiqueta que puso quien pide.
 */

const sessionField = z
  .string()
  .min(1)
  .max(60)
  .describe('El id de la pestaña, tal como lo devolvió browser.open_page');

/**
 * Lo que el modelo ve de la página. Acotado: es contexto, no un volcado.
 *
 * DOS TAMAÑOS, Y EL PORQUÉ EN TOKENS. Una navegación son diez o doce actos, y
 * cada acto devuelve la página fresca; a vista completa (~1.500 tokens) el
 * transcript del turno engorda cuadráticamente y se paga en cada paso
 * siguiente. Así que actuar devuelve la vista de MANIOBRA — dónde estoy y con
 * qué puedo actuar: url, avisos, elementos y un pellizco de texto — y LEER
 * (browser.read_page) devuelve la página entera. Es la misma división del
 * prompt del sistema: snapshot→act→read; el texto largo se pide cuando toca
 * responder con él, no en cada click.
 */
function viewOf(snapshot: PageSnapshot, size: 'full' | 'lite' = 'full', elementOffset = 0) {
  const lite = size === 'lite';
  return {
    url: snapshot.url,
    title: snapshot.title,
    ...(lite ? {} : { headings: snapshot.headings.slice(0, 8) }),
    alerts: snapshot.alerts.slice(0, 6),
    text: snapshot.text.slice(0, lite ? 700 : 2_500),
    nextElementOffset:
      elementOffset + (lite ? 35 : 50) < snapshot.elements.length
        ? elementOffset + (lite ? 35 : 50)
        : null,
    elements: snapshot.elements
      .slice(elementOffset, elementOffset + (lite ? 35 : 50))
      .map((el) => ({
        ref: el.ref,
        role: el.role,
        name: el.name,
        ...(el.value !== null && el.value !== '' ? { value: el.value } : {}),
        ...(el.disabled ? { disabled: true } : {}),
      })),
  };
}

const viewSchema = z.object({
  url: z.string(),
  title: z.string(),
  // Opcional porque la vista de maniobra (viewOf 'lite') no los trae — y un
  // esquema que exige lo que la dieta de tokens quitó convierte CADA acto en
  // «Invalid output [VALIDATION]». Pasó en producción la misma tarde.
  headings: z.array(z.string()).optional(),
  alerts: z.array(z.string()),
  text: z.string(),
  nextElementOffset: z.number().nullable().optional(),
  elements: z.array(
    z.object({
      ref: z.string(),
      role: z.string(),
      name: z.string(),
      value: z.string().optional(),
      disabled: z.boolean().optional(),
      // Tu Chrome: contraseña, tarjeta o código. Sin valor y sin forma de llenarse aquí.
      sensitive: z.boolean().optional(),
    }),
  ),
});

/**
 * La ref del modelo, resuelta contra una mirada fresca y verificada contra el
 * nombre que el modelo dice haber leído. Devuelve el elemento o una frase.
 */
function resolveRef(
  snapshot: PageSnapshot,
  ref: string,
  claimedName: string,
): { el: SnapshotEntry } | { stale: string } {
  const el = snapshot.elements.find((e) => e.ref === ref);
  if (!el) {
    return {
      stale: `La página ya no tiene un elemento ${ref}. Cambió desde tu último vistazo: mira los elementos de ahora y elige de nuevo.`,
    };
  }
  const wanted = claimedName.trim().toLowerCase();
  const actual = (el.name ?? '').trim().toLowerCase();
  // Igualdad laxa: el nombre accesible de un botón no cambia por un espacio,
  // y exigir igualdad estricta convertiría cada tilde en un reintento.
  if (
    wanted &&
    actual &&
    actual !== wanted &&
    !actual.includes(wanted) &&
    !wanted.includes(actual)
  ) {
    return {
      stale: `El elemento ${ref} ahora se llama «${el.name}», no «${claimedName}». La página cambió: mira de nuevo antes de actuar.`,
    };
  }
  return { el };
}

// Los frenos de live-guard.ts, con su memoria corta por proceso.
const stalls = new StallTracker();
const hands = new RaisedHands();

/**
 * Levanta la mano en nombre del modelo. Nunca tumba el gesto: si el servicio
 * no contesta, el modelo igual recibe la frase y la pide él.
 */
async function raiseHand(
  transport: BrowserTransport,
  sessionId: string,
  owner: string,
  reason: string,
): Promise<boolean> {
  try {
    const asked = await transport.control(sessionId, 'request', reason, owner);
    return asked.ok;
  } catch {
    return false;
  }
}

/**
 * Si la página trae un captcha, la mano se levanta sola (una vez por página)
 * y el modelo recibe la orden de detenerse. Devuelve lo que la persona ve, o
 * null si no hay nada que pedir.
 */
async function challengeCheck(
  transport: BrowserTransport,
  sessionId: string,
  owner: string,
  snapshot: PageSnapshot,
): Promise<{ waitingForPerson: string; note: string } | null> {
  const challenge = challengeIn(snapshot);
  if (!challenge) return null;
  if (!hands.first(sessionId, snapshot.url)) {
    return null;
  }
  stalls.reset(sessionId);
  await raiseHand(transport, sessionId, owner, challenge.reason);
  return {
    waitingForPerson: challenge.reason,
    note: 'La página tiene una verificación «no soy un robot». Eso lo resuelve la persona, nunca tú: ya le pedí ayuda en la pantalla. Termina tu turno diciéndole en una frase que la espera; cuando devuelva el control, mira la página con browser.read_page y sigue.',
  };
}

// ---------------------------------------------------------------------------
// LLAVES GUARDADAS. Las credenciales del cofre (credentials.ts) que antes
// solo servían a los trámites aprendidos, ahora también en la pestaña viva.
// ---------------------------------------------------------------------------

/** ¿Quién usa las llaves de la empresa? Quien puede guardarlas: un administrador. */
async function isOrgAdmin(db: import('@supabase/supabase-js').SupabaseClient, userId: string) {
  const { data, error } = await db.from('users').select('role').eq('id', userId).maybeSingle();
  if (error) return false;
  return (data as { role?: string } | null)?.role === 'org_admin';
}

/** Las llaves cuyo origen es exactamente el de la página. Nunca valores. */
async function savedLoginsFor(
  db: import('@supabase/supabase-js').SupabaseClient,
  url: string,
): Promise<CredentialSummary[]> {
  const origin = originOf(url);
  if (!origin) return [];
  try {
    return (await listCredentials(db)).filter((c) => originOf(c.host) === origin);
  } catch {
    return [];
  }
}

const hasPasswordField = (snapshot: PageSnapshot) =>
  snapshot.elements.some((e) => e.type === 'password');

/**
 * El aviso que el modelo lee cuando el sitio tiene llave guardada. Solo para
 * administradores: a nadie más le sirve saber que existe.
 */
async function savedLoginHint(
  ctx: { db: import('@supabase/supabase-js').SupabaseClient; userId: string },
  snapshot: PageSnapshot,
): Promise<{ savedLogins: { id: string; label: string; fields: string[] }[] } | null> {
  if (!hasPasswordField(snapshot)) return null;
  const found = await savedLoginsFor(ctx.db, snapshot.url);
  if (found.length === 0 || !(await isOrgAdmin(ctx.db, ctx.userId))) return null;
  return {
    savedLogins: found.map((c) => ({ id: c.id, label: c.label, fields: c.fieldNames })),
  };
}

const savedLoginsSchema = z
  .array(z.object({ id: z.string(), label: z.string(), fields: z.array(z.string()) }))
  .optional()
  .describe('Llaves guardadas de la empresa para ESTE sitio: entra con browser.use_saved_login.');

function bestTarget(el: SnapshotEntry): Target | null {
  return el.targets[0] ?? null;
}

export const browserOpenPage = registerTool({
  id: 'browser.open_page',
  description:
    'Abre una página web en una pestaña VIVA que la persona ve en el chat mientras tú navegas — para sitios donde NO hay un trámite aprendido (browser.list_flows dice cuáles hay). Sirve para «entra al portal y mira», «revisa qué dice esa página cuando te logueas», «haz esta diligencia de una vez en este sitio»: navegar, llenar formularios, consultar resultados, con la persona mirando en vivo y pudiendo tomar el control cuando un paso sea suyo (un captcha, una clave). Devuelve el id de la pestaña y lo que hay en la página: úsalo con browser.act para actuar, browser.read_page para leer, browser.ask_person cuando necesites manos humanas y browser.request_secret cuando un campo pida una contraseña. NO es para búsquedas (web.search) ni para leer una página estática (web.scrape): es para OPERAR un sitio.',
  inputSchema: z.object({
    url: z.string().url().max(600).describe('La dirección completa, con https://'),
    profileId: z
      .string()
      .uuid()
      .optional()
      .describe('Perfil al que tienes acceso; omite para tu navegador personal.'),
    purpose: z
      .string()
      .max(200)
      .describe(
        'Qué vas a hacer ahí, en una frase. Es lo que la persona aprueba y lo que queda en la auditoría.',
      ),
  }),
  outputSchema: z.object({
    sessionId: z.string(),
    page: viewSchema,
    /** Ruta de la foto chica del paso (shot-ref.ts); la pantalla la carga, el modelo no la necesita. */
    thumbnail: z.string().optional(),
    guidance: z.string(),
    /** La mano que la herramienta levantó sola (captcha); la tarjeta lo dice. */
    waitingForPerson: z.string().optional(),
    savedLogins: savedLoginsSchema,
  }),
  // Una vez por RATO, no por pestaña: la persona aprueba «voy a entrar a X a
  // hacer Y» y desde ahí mira en vivo. Los actos dentro de la pestaña quedan
  // auditados uno a uno, y las aperturas siguientes de la misma conversación
  // heredan el sí durante 15 minutos (conversation-grace.ts) — el «cierra esa
  // y vuelve a entrar» no merece una segunda tarjeta idéntica.
  requiresConfirmation: true,
  conversationGrace: 15 * 60_000,
  rateLimit: { perMinute: 6 },
  handler: async (input, ctx) => {
    // El piso SSRF, aquí para que la frase llegue en el turno; el servicio lo
    // vuelve a aplicar aunque este lado falle (live-target.ts dice por qué dos).
    const forbidden = forbiddenTargetReason(input.url);
    if (forbidden) throw new Error(forbidden);
    const transport = createHttpTransport(ctx.logger);
    const profile = input.profileId
      ? await getBrowserProfile(ctx.db, input.profileId, ctx.userId)
      : await defaultBrowserProfile(ctx.db, ctx.organizationId, ctx.userId);
    const opened = await transport.openSession(
      input.url,
      browserActorKey(ctx.organizationId, ctx.userId),
      profileRef(profile),
    );
    if (!opened.ok) throw new Error(opened.reason);
    const thumbnail = shotUrl(opened.data.sessionId, opened.data.shotId);
    const owner = browserActorKey(ctx.organizationId, ctx.userId);
    const blocked = await challengeCheck(
      transport,
      opened.data.sessionId,
      owner,
      opened.data.snapshot,
    );
    const hint = blocked ? null : await savedLoginHint(ctx, opened.data.snapshot);
    return {
      sessionId: opened.data.sessionId,
      page: viewOf(opened.data.snapshot),
      ...(hint ?? {}),
      ...(thumbnail ? { thumbnail } : {}),
      ...(blocked ? { waitingForPerson: blocked.waitingForPerson } : {}),
      guidance: blocked
        ? blocked.note
        : 'La persona está viendo esta pestaña en vivo en el chat. Actúa con browser.act usando la ref Y el name del elemento. ' +
          'Si aparece un captcha, un 2FA o cualquier paso que necesite manos humanas, usa browser.ask_person y DETENTE. ' +
          'Si un campo pide una contraseña u otro secreto, usa browser.request_secret — nunca pidas que te la escriban en el chat. ' +
          'Cuando termines, cierra con browser.close_page.',
    };
  },
});

export const browserAct = registerTool({
  id: 'browser.act',
  description:
    'Da UN paso en la pestaña viva que abriste con browser.open_page: click en un botón o enlace, llenar un campo, elegir una opción, marcar una casilla, presionar una tecla o navegar a otra URL. Señala el elemento con su ref y su name tal como los viste en el último vistazo — si la página cambió debajo tuyo, la herramienta no actúa y te devuelve la página como está ahora. Devuelve siempre la página fresca después del paso, así que el patrón es: actuar, leer lo que devolvió, decidir el siguiente paso. Si te contesta que una persona está conduciendo, NO insistas: espera a que te avise.',
  inputSchema: z.object({
    sessionId: sessionField,
    action: z
      .enum([
        'click',
        'fill',
        'select',
        'check',
        'press',
        'goto',
        'wait',
        'select_text',
        'copy',
        'paste',
        'copy_selection',
        'scroll',
      ])
      .describe(
        'click | fill | select | check | press | goto | wait | select_text (selecciona el texto del elemento) | copy (selecciona y copia al portapapeles de esta sesión) | paste (pega ese portapapeles en el elemento destino) | copy_selection (copia la selección actual sin ref) | scroll (desplaza la página con scrollY sin ref)',
      ),
    ref: z
      .string()
      .max(12)
      .optional()
      .describe('La ref del elemento del último vistazo (e5). Obligatoria salvo goto y wait.'),
    name: z
      .string()
      .max(120)
      .optional()
      .describe(
        'El name del elemento tal como lo leíste. Es la verificación de que la página no cambió.',
      ),
    text: z
      .string()
      .max(500)
      .optional()
      .describe('El texto a escribir, la opción a elegir o la tecla a presionar.'),
    url: z.string().url().max(600).optional().describe('Solo para goto.'),
    scrollY: z
      .number()
      .int()
      .min(-3000)
      .max(3000)
      .optional()
      .describe(
        'Píxeles verticales para scroll; positivo baja. Luego usa read_page para leer lo que el sitio haya cargado.',
      ),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    message: z.string(),
    page: viewSchema.optional(),
    /** Ruta de la foto chica del paso (shot-ref.ts); la pantalla la carga, el modelo no la necesita. */
    thumbnail: z.string().optional(),
    /** La mano que la herramienta levantó sola (captcha o atasco); la tarjeta lo dice. */
    waitingForPerson: z.string().optional(),
    /** Gestos seguidos sin que la página cambie. */
    stalled: z.number().optional(),
  }),
  rateLimit: { perMinute: 40 },
  handler: async (input, ctx) => {
    // Pestaña del Chrome de la persona (sesión chr_…): otro camino, mismas formas.
    if (isChromeSessionId(input.sessionId)) return chromeAct(ctx, input, ctx.signal);
    const transport = createHttpTransport(ctx.logger);
    const owner = browserActorKey(ctx.organizationId, ctx.userId);

    if (input.action === 'goto' && input.url) {
      const forbidden = forbiddenTargetReason(input.url);
      if (forbidden) return { ok: false, message: forbidden };
    }

    let target: Target | null = null;
    if (!['goto', 'wait', 'copy_selection', 'scroll'].includes(input.action)) {
      if (!input.ref) {
        return {
          ok: false,
          message: 'Ese gesto necesita la ref de un elemento del último vistazo.',
        };
      }
      // La mirada fresca contra la que se resuelve la ref. Es una petición
      // más, y es el precio de no actuar nunca sobre una página imaginada.
      const fresh = await transport.read(input.sessionId, owner);
      if (!fresh.ok) return { ok: false, message: fresh.reason };
      const resolved = resolveRef(fresh.data, input.ref, input.name ?? '');
      if ('stale' in resolved) {
        return { ok: false, message: resolved.stale, page: viewOf(fresh.data, 'lite') };
      }
      // Regla de la casa: un captcha lo resuelve una persona. Ni un clic.
      if (isChallengeElement(resolved.el)) {
        const reason =
          'Hay una verificación «no soy un robot» en la página. Resuélvela tú y devuélveme el control para seguir.';
        await raiseHand(transport, input.sessionId, owner, reason);
        hands.first(input.sessionId, fresh.data.url);
        return {
          ok: false,
          waitingForPerson: reason,
          message:
            'Ese elemento es parte de una verificación «no soy un robot»: eso lo resuelve la persona, nunca tú. Ya le pedí ayuda en la pantalla; termina tu turno y espera su aviso.',
          page: viewOf(fresh.data, 'lite'),
        };
      }
      stalls.seen(input.sessionId, fresh.data);
      target = bestTarget(resolved.el);
      if (!target) {
        return {
          ok: false,
          message: `El elemento ${input.ref} no tiene forma estable de señalarse. Prueba otro camino.`,
        };
      }
    }

    const acted = await transport.act({
      sessionId: input.sessionId,
      action: input.action === 'wait' ? 'wait_for' : input.action,
      target,
      text: input.action === 'scroll' ? String(input.scrollY ?? 800) : (input.text ?? ''),
      url: input.url ?? '',
      owner,
    });
    if (!acted.ok) return { ok: false, message: acted.reason };
    const thumbnail = shotUrl(input.sessionId, acted.data.shotId);
    const base = acted.data.ok
      ? `Hecho${acted.data.matchedTarget ? ` sobre ${acted.data.matchedTarget}` : ''}.`
      : `No se pudo: ${acted.data.error ?? 'sin detalle'}. La página de ahora viene abajo; decide con ella.`;
    const page = viewOf(acted.data.snapshot, 'lite');

    // ¿El paso llevó a un captcha? Mano arriba y alto.
    const blocked = await challengeCheck(transport, input.sessionId, owner, acted.data.snapshot);
    if (blocked) {
      return {
        ok: acted.data.ok,
        ...(thumbnail ? { thumbnail } : {}),
        waitingForPerson: blocked.waitingForPerson,
        message: `${base} ${blocked.note}`,
        page,
      };
    }

    // ¿Va dando vueltas? Se cuenta, se avisa y, si sigue, se pide ayuda.
    const stalled = stalls.record(
      input.sessionId,
      input.action,
      acted.data.ok,
      acted.data.snapshot,
    );
    const warning = stallMessage(stalled);
    let waitingForPerson: string | undefined;
    if (
      stalled >= STALL_ASK &&
      (await raiseHand(transport, input.sessionId, owner, STALL_ASK_REASON))
    ) {
      waitingForPerson = STALL_ASK_REASON;
      stalls.reset(input.sessionId);
    }
    return {
      ok: acted.data.ok,
      ...(thumbnail ? { thumbnail } : {}),
      ...(waitingForPerson ? { waitingForPerson } : {}),
      ...(stalled > 0 ? { stalled } : {}),
      message: warning ? `${base} ${warning}` : base,
      // La vista de maniobra. Para LEER el contenido está browser.read_page.
      page,
    };
  },
});

export const browserReadPage = registerTool({
  id: 'browser.read_page',
  description:
    'Lee el contenido cargado de la página y sus iframes en content.text; continúa con content.nextOffset hasta que sea null. Las limitaciones y marcos inaccesibles se indican explícitamente. También vuelve a mirar la pestaña viva sin tocar nada: la URL donde quedó, el texto visible y los elementos con los que se puede actuar. Úsala después de que una persona condujo, cuando un paso falló o para leer el resultado de una consulta. Para localizar un control puedes pasar findControl con un objetivo concreto y la acción prevista: si Jev está habilitado devuelve una sugerencia basada en los elementos visibles. No ejecuta nada; usa browser.act con ref y name después de comprobarla. Una sugerencia no autoriza acciones externas.',
  inputSchema: z.object({
    sessionId: sessionField,
    findControl: z
      .object({
        goal: z
          .string()
          .min(3)
          .max(400)
          .describe(
            'El control que necesitas, por ejemplo abrir la sección de certificados. No incluyas contraseñas ni valores a escribir.',
          ),
        action: z.enum(['click', 'fill', 'select', 'check']),
      })
      .optional(),
    elementOffset: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Usa page.nextElementOffset para ver más controles del mismo snapshot.'),
    offset: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe(
        'Posición para continuar leyendo: usa content.nextOffset de la respuesta anterior.',
      ),
  }),
  outputSchema: z.object({
    page: viewSchema,
    /** Ruta de la foto chica del paso (shot-ref.ts); la pantalla la carga, el modelo no la necesita. */
    thumbnail: z.string().optional(),
    controlSuggestion: z
      .object({
        status: z.enum(['matched', 'uncertain', 'unavailable']),
        ref: z.string().optional(),
        name: z.string().optional(),
        confidence: z.number().optional(),
      })
      .optional(),
    /** La mano que la herramienta levantó sola (captcha); la tarjeta lo dice. */
    waitingForPerson: z.string().optional(),
    guidance: z.string().optional(),
    savedLogins: savedLoginsSchema,
    content: z
      .object({
        text: z.string(),
        offset: z.number(),
        nextOffset: z.number().nullable(),
        totalCharacters: z.number(),
        sources: z.array(
          z.object({
            url: z.string(),
            path: z.array(z.object({ url: z.string(), name: z.string() })),
            characters: z.number(),
            readable: z.boolean(),
          }),
        ),
        omittedFrames: z.number(),
        limitation: z.string(),
      })
      .optional(),
  }),
  rateLimit: { perMinute: 40 },
  handler: async (input, ctx) => {
    if (isChromeSessionId(input.sessionId)) return chromeRead(ctx, input, ctx.signal);
    const transport = createHttpTransport(ctx.logger);
    const fresh = await transport.read(
      input.sessionId,
      browserActorKey(ctx.organizationId, ctx.userId),
      { shot: true },
    );
    if (!fresh.ok) throw new Error(fresh.reason);
    const blocked = await challengeCheck(
      transport,
      input.sessionId,
      browserActorKey(ctx.organizationId, ctx.userId),
      fresh.data,
    );
    const thumbnail = shotUrl(input.sessionId, fresh.data.shotId);
    const content = await transport.content?.(
      input.sessionId,
      browserActorKey(ctx.organizationId, ctx.userId),
      input.offset ?? 0,
    );
    if (content && !content.ok) throw new Error(content.reason);
    const suggestion = input.findControl
      ? await choosePageControl(
          {
            step: {
              action: input.findControl.action,
              label: input.findControl.goal,
              targets: [],
              landmarks: [],
            },
            stepIndex: 0,
            context: { before: [], after: [] },
            snapshot: {
              ...fresh.data,
              elements: fresh.data.elements.slice(
                input.elementOffset ?? 0,
                (input.elementOffset ?? 0) + 50,
              ),
            },
          },
          'locate',
          ctx.signal,
        )
      : undefined;
    return {
      page: viewOf(fresh.data, 'full', input.elementOffset ?? 0),
      ...(thumbnail ? { thumbnail } : {}),
      ...(blocked ? { waitingForPerson: blocked.waitingForPerson, guidance: blocked.note } : {}),
      ...((blocked ? null : await savedLoginHint(ctx, fresh.data)) ?? {}),
      ...(input.findControl
        ? {
            controlSuggestion: suggestion
              ? {
                  status: 'matched' as const,
                  ref: suggestion.ref,
                  name: suggestion.name,
                  confidence: suggestion.confidence,
                }
              : { status: suggestion === null ? ('uncertain' as const) : ('unavailable' as const) },
          }
        : {}),
      ...(content?.ok ? { content: content.data } : {}),
    };
  },
});

export const browserAskPerson = registerTool({
  id: 'browser.ask_person',
  description:
    'Levanta la mano: le pide a la persona que tome el control de la pestaña viva porque el siguiente paso necesita manos humanas — un captcha, un «no soy un robot», un 2FA en su celular, una decisión que no es tuya. La persona ve tu razón en la tarjeta del chat, conduce con su mouse y su teclado, y te avisa cuando devuelve el control. Después de llamarla, DETENTE: termina tu turno diciendo qué esperas, no sigas actuando. Nada de lo que la persona haga mientras conduce te llega — cuando retomes, mira la página con browser.read_page porque pudo cambiar entera.',
  inputSchema: z.object({
    sessionId: sessionField,
    reason: z
      .string()
      .min(5)
      .max(300)
      .describe(
        'Qué necesitas que haga, en sus palabras: «marca la casilla “no soy un robot”», «ingresa el código que te llegó al celular».',
      ),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    sessionId: z.string(),
    reason: z.string(),
    message: z.string(),
  }),
  rateLimit: { perMinute: 10 },
  handler: async (input, ctx) => {
    if (isChromeSessionId(input.sessionId)) return chromeAskPerson(ctx, input, ctx.signal);
    const transport = createHttpTransport(ctx.logger);
    const asked = await transport.control(
      input.sessionId,
      'request',
      input.reason,
      browserActorKey(ctx.organizationId, ctx.userId),
    );
    if (!asked.ok) throw new Error(asked.reason);
    stalls.reset(input.sessionId);
    return {
      ok: true,
      // La tarjeta del chat se dibuja con esto: qué pestaña y qué se pide.
      sessionId: input.sessionId,
      reason: input.reason,
      message:
        'Listo, la persona ya ve tu pedido sobre la pantalla en vivo. Termina tu turno aquí y dile qué esperas. Cuando te devuelva el control te va a avisar en el chat; entonces mira la página de nuevo antes de seguir.',
    };
  },
});

export const browserRequestSecret = registerTool({
  id: 'browser.request_secret',
  description:
    'Un campo de la página pide una contraseña, un token o cualquier secreto: señálalo con esta herramienta y la persona lo escribirá en una caja enmascarada que va DIRECTO a la página — tú no verás el valor nunca, ni debe aparecer jamás en el chat. Úsala en cuanto un login te lo pida (si la vista trae savedLogins para este sitio, usa primero browser.use_saved_login); NUNCA le pidas a nadie que escriba una clave en la conversación, y nunca intentes llenar un campo de contraseña con browser.act. Después de llamarla, detente y espera el aviso de la persona.',
  inputSchema: z.object({
    sessionId: sessionField,
    ref: z.string().max(12).describe('La ref del campo, del último vistazo.'),
    name: z.string().max(120).describe('El name del campo tal como lo leíste.'),
    label: z
      .string()
      .min(3)
      .max(120)
      .describe('Cómo se le nombra el secreto a la persona: «Contraseña del portal de la DIAN».'),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    sessionId: z.string().optional(),
    label: z.string().optional(),
    message: z.string(),
  }),
  rateLimit: { perMinute: 10 },
  handler: async (input, ctx) => {
    if (isChromeSessionId(input.sessionId)) return chromeRequestSecret(ctx, input, ctx.signal);
    const transport = createHttpTransport(ctx.logger);
    const owner = browserActorKey(ctx.organizationId, ctx.userId);
    const fresh = await transport.read(input.sessionId, owner);
    if (!fresh.ok) throw new Error(fresh.reason);
    const resolved = resolveRef(fresh.data, input.ref, input.name);
    if ('stale' in resolved) return { ok: false, message: resolved.stale };
    const target = bestTarget(resolved.el);
    if (!target) {
      return {
        ok: false,
        message: 'Ese campo no tiene forma estable de señalarse. Mira la página de nuevo.',
      };
    }
    const asked = await transport.requestSecret(input.sessionId, target, input.label, owner);
    if (!asked.ok) throw new Error(asked.reason);
    return {
      ok: true,
      sessionId: input.sessionId,
      label: input.label,
      message: `La persona ya tiene la caja para escribir «${input.label}» directo en la página. Termina tu turno y espera su aviso; el valor no te va a llegar, y así es como debe ser.`,
    };
  },
});

export const browserUseSavedLogin = registerTool({
  id: 'browser.use_saved_login',
  description:
    'Entra a un sitio con la llave que la empresa guardó para ESE sitio (el cofre de credenciales): señalas qué campo de la página recibe cada dato de la llave (usuario, contraseña…) y el servicio los escribe directo — tú no ves los valores nunca y nadie tiene que escribirlos. Úsala cuando browser.open_page o browser.read_page te devuelvan savedLogins. Solo escribe si la página sigue en el mismo sitio de la llave (ni un subdominio distinto, ni un iframe ajeno). Después pulsa tú el botón de ingresar con browser.act. Sin llave para el sitio, usa browser.request_secret.',
  inputSchema: z.object({
    sessionId: sessionField,
    credentialId: z
      .string()
      .uuid()
      .optional()
      .describe('El id de savedLogins; omítelo si solo hay una llave para el sitio.'),
    fields: z
      .array(
        z.object({
          field: z
            .string()
            .min(1)
            .max(60)
            .describe('El nombre del dato en la llave (de savedLogins.fields).'),
          ref: z.string().max(12).describe('La ref del campo de la página, del último vistazo.'),
          name: z.string().max(120).describe('El name del campo tal como lo leíste.'),
        }),
      )
      .min(1)
      .max(6),
  }),
  outputSchema: z.object({
    ok: z.boolean(),
    message: z.string(),
    /** Qué datos de la llave se escribieron. Nombres, jamás valores. */
    filled: z.array(z.string()).optional(),
    label: z.string().optional(),
    savedLogins: savedLoginsSchema,
    page: viewSchema.optional(),
  }),
  rateLimit: { perMinute: 6 },
  handler: async (input, ctx) => {
    if (isChromeSessionId(input.sessionId)) {
      return {
        ok: false,
        message:
          'Las llaves de la empresa no se usan en el Chrome de la persona: ahí ella ya tiene su sesión. Si hace falta una clave, usa browser.request_secret.',
      };
    }
    if (!(await isOrgAdmin(ctx.db, ctx.userId))) {
      return {
        ok: false,
        message:
          'Solo un administrador de la empresa puede entrar con las llaves guardadas. Pídele la clave a la persona con browser.request_secret.',
      };
    }
    const transport = createHttpTransport(ctx.logger);
    const owner = browserActorKey(ctx.organizationId, ctx.userId);
    const fresh = await transport.read(input.sessionId, owner);
    if (!fresh.ok) throw new Error(fresh.reason);
    const origin = originOf(fresh.data.url);
    const candidates = await savedLoginsFor(ctx.db, fresh.data.url);
    const credential = input.credentialId
      ? candidates.find((c) => c.id === input.credentialId)
      : candidates.length === 1
        ? candidates[0]
        : undefined;
    if (!credential) {
      return {
        ok: false,
        message:
          candidates.length === 0
            ? `No hay una llave guardada para ${origin || 'esta página'}. Usa browser.request_secret para que la persona escriba la clave.`
            : 'Hay varias llaves para este sitio: repite con el credentialId de la que corresponde.',
        ...(candidates.length > 0
          ? {
              savedLogins: candidates.map((c) => ({
                id: c.id,
                label: c.label,
                fields: c.fieldNames,
              })),
            }
          : {}),
      };
    }

    const targets: { field: string; target: Target }[] = [];
    for (const f of input.fields) {
      if (!credential.fieldNames.includes(f.field)) {
        return {
          ok: false,
          message: `La llave «${credential.label}» no tiene el dato «${f.field}». Sus datos son: ${credential.fieldNames.join(', ')}.`,
        };
      }
      const resolved = resolveRef(fresh.data, f.ref, f.name);
      if ('stale' in resolved) {
        return { ok: false, message: resolved.stale, page: viewOf(fresh.data, 'lite') };
      }
      if (isChallengeElement(resolved.el)) {
        return { ok: false, message: 'Ese campo es parte de un captcha, no de un login.' };
      }
      const target = bestTarget(resolved.el);
      if (!target) {
        return {
          ok: false,
          message: `El campo ${f.ref} no tiene forma estable de señalarse. Mira la página de nuevo.`,
        };
      }
      targets.push({ field: f.field, target });
    }

    // La única vez que el valor existe en Cortex: de unlockForRun al cuerpo
    // de la petición, y fuera de alcance al salir de este bloque.
    let result: Awaited<ReturnType<NonNullable<BrowserTransport['fillSavedLogin']>>>;
    {
      const values = await unlockForRun(ctx.db, credential.id, origin);
      const fills = targets
        .filter((t) => typeof values[t.field] === 'string' && values[t.field] !== '')
        .map((t) => ({ target: t.target, value: values[t.field] as string }));
      if (fills.length === 0) {
        return {
          ok: false,
          message: `La llave «${credential.label}» no tiene valor guardado para esos datos.`,
        };
      }
      if (!transport.fillSavedLogin)
        throw new Error('El servicio de navegador no sabe usar llaves.');
      result = await transport.fillSavedLogin(
        input.sessionId,
        fills,
        origin,
        owner,
        credential.label,
      );
    }
    if (!result.ok) throw new Error(result.reason);
    if (!result.data.ok) {
      return {
        ok: false,
        message: `No escribí la llave: ${result.data.error ?? 'sin detalle'}. Mira la página de nuevo; si sigue sin funcionar, usa browser.request_secret.`,
      };
    }
    const filled = targets.slice(0, result.data.filled).map((t) => t.field);
    return {
      ok: true,
      label: credential.label,
      filled,
      message: `Escribí ${filled.join(' y ')} de la llave «${credential.label}». Ahora pulsa el botón de ingresar con browser.act y mira si entró.`,
    };
  },
});

export const browserClosePage = registerTool({
  id: 'browser.close_page',
  description:
    'Cierra la pestaña viva cuando la diligencia terminó o ya no hace falta. Ciérrala siempre que acabes: una pestaña abierta ocupa un puesto que otra diligencia puede necesitar.',
  inputSchema: z.object({ sessionId: sessionField }),
  outputSchema: z.object({ ok: z.boolean() }),
  rateLimit: { perMinute: 10 },
  handler: async (input, ctx) => {
    if (isChromeSessionId(input.sessionId)) return chromeClose(ctx, input.sessionId, ctx.signal);
    const transport = createHttpTransport(ctx.logger);
    const raw = await transport.closeSession(
      input.sessionId,
      browserActorKey(ctx.organizationId, ctx.userId),
    );
    // Una sola línea en /actividad por visita, con lo que pasó en ella (visit.ts).
    const visit = parseVisit(raw);
    if (visit) {
      await recordVisit({
        db: ctx.db,
        userId: ctx.userId,
        agentId: ctx.agentId,
        conversationId: ctx.conversationId ?? null,
        sessionId: input.sessionId,
        closedBy: 'cortex',
        visit,
      });
    }
    stalls.reset(input.sessionId);
    hands.forget(input.sessionId);
    return { ok: true };
  },
});

/**
 * CORTEX EN TU CHROME: abrir una pestaña en el navegador REAL de la persona.
 *
 * Es una herramienta APARTE de browser.open_page, y a propósito. open_page
 * declara una concesión de conversación de 15 minutos y puede delegarse con
 * un plan o un mandato; si ésta compartiera su identificador, un «sí» dado
 * para una pestaña en la nube valdría también para entrar con las sesiones
 * abiertas del banco de la persona. Aquí NO: cada apertura es una tarjeta
 * nueva, sin concesión (mandatory-confirmation.ts la lista), y además la
 * extensión le pregunta a la persona por cada sitio. El resto de gestos
 * (browser.act, read_page, ask_person, request_secret, close_page) sirven las
 * dos clases de pestaña: el id `chr_…` las lleva por este camino.
 */
export const browserOpenChromePage = registerTool({
  id: 'browser.open_chrome_page',
  description:
    'Abre una página en el Chrome REAL de la persona (extensión «Cortex en tu Chrome»), con las sesiones que ella ya tiene abiertas — su portal del banco, la DIAN, un sistema con doble factor — donde el navegador en la nube no puede entrar. Úsala SOLO cuando lo pedido necesita SU sesión iniciada; para cualquier otro sitio usa browser.open_page. Pide su aprobación cada vez, y la extensión le pregunta además por cada sitio (solo esta vez / siempre / nunca). Devuelve el id de pestaña (chr_…) y lo que hay en la página; después se maneja con browser.act, browser.read_page, browser.ask_person, browser.request_secret y browser.close_page igual que la pestaña normal. Sin Chrome conectado falla con las instrucciones para emparejarlo.',
  inputSchema: z.object({
    url: z.string().url().max(600).describe('La dirección completa, con https://'),
    purpose: z
      .string()
      .min(3)
      .max(200)
      .describe(
        'Qué vas a hacer ahí, en una frase. Es lo que la persona aprueba y lo que queda en la auditoría.',
      ),
  }),
  outputSchema: z.object({
    sessionId: z.string(),
    page: viewSchema,
    thumbnail: z.string().optional(),
    guidance: z.string(),
  }),
  requiresConfirmation: true,
  rateLimit: { perMinute: 4 },
  handler: async (input, ctx) => {
    const forbidden = forbiddenTargetReason(input.url);
    if (forbidden) throw new Error(forbidden);
    return chromeOpen(ctx, input, ctx.signal);
  },
});
