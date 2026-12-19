import type { Logger } from '@cortex/core';
import type { ProfileRef } from './profiles';
import type { PageSnapshot, ReplayResponse, Step, Target } from './types';

/**
 * Transport to the browser service.
 *
 * Same shape and the same reasoning as `vehicles/client.ts`: a portal that is
 * down, a captcha that will not solve and a plate that does not exist are
 * ordinary operating conditions rather than bugs, so nothing here throws. A
 * thrown error would abort the whole Cortex turn; a returned failure lets the
 * caller say a plain sentence about what happened.
 *
 * WHY IT IS AN INTERFACE AND NOT JUST A FUNCTION. Every test in this module
 * substitutes a fake -- which is how "a replay never calls the model" can be
 * asserted rather than hoped for, and how a broken portal can be simulated
 * without one. The HTTP implementation below is one line of `fetch`; the
 * interface is the part with a reason.
 */

export interface ReplayCall {
  owner?: string;
  profile?: ProfileRef;
  runId: string;
  startUrl: string;
  steps: Step[];
  inputs: Record<string, string>;
  /** Decrypted for exactly this call. Never logged, never persisted. */
  secrets: Record<string, string>;
  /**
   * The files this run's `upload` steps will attach, keyed by STEP INDEX.
   *
   * Keyed by index rather than by the reference string so that neither side
   * has to render `{{holes}}` and agree with the other about the result. The
   * service resolves nothing here: it is handed bytes and a step number.
   *
   * A step whose reference is `download` is deliberately absent — those bytes
   * only exist inside the run that is about to happen, and the service takes
   * them from the file it just fetched. See uploads.ts.
   */
  files?: Record<string, { filename: string; mimeType: string; base64: string }>;
  timeoutMs?: number;
}

/**
 * Carrying on in a tab a person just unlocked.
 *
 * `inputs` is the whole point of this call existing separately from a replay:
 * it carries the ONE value the pause was waiting for — the code the bank
 * texted — merged into the inputs the run already had. Everything else about
 * the run (the steps, the credentials, the files) is still held by the
 * service, next to the tab it belongs to.
 */
export interface ResumeCall {
  owner?: string;
  sessionId: string;
  fromIndex: number;
  /** Merged over the original run's inputs. Usually one key. */
  inputs?: Record<string, string>;
}

export interface ActCall {
  sessionId: string;
  action: string;
  target?: Target | null;
  text?: string;
  url?: string;
  /** El id de la organización dueña de la pestaña. */
  owner?: string;
}

export interface ActResult {
  ok: boolean;
  error?: string;
  matchedTarget: string | null;
  snapshot: PageSnapshot;
  /** Id de la foto chica del paso (el servicio guarda los bytes; ver `shotUrl`). */
  shotId?: string;
}

/** El estado del volante, como lo cuenta el servicio. */
export interface ControlView {
  driver: 'bot' | 'human';
  help: { reason: string; requestedAt: number } | null;
  secret: { label: string; requestedAt: number } | null;
  url: string;
  title: string;
}

export interface PageContent {
  text: string;
  offset: number;
  nextOffset: number | null;
  totalCharacters: number;
  sources: {
    url: string;
    path: { url: string; name: string }[];
    characters: number;
    readable: boolean;
  }[];
  omittedFrames: number;
  limitation: string;
}
export interface BrowserTransport {
  content?(
    sessionId: string,
    owner?: string,
    offset?: number,
  ): Promise<TransportResult<PageContent>>;
  configured(): boolean;
  replay(call: ReplayCall): Promise<TransportResult<ReplayResponse>>;
  /** Carry on in a tab held open at a pause. See `ResumeCall`. */
  resume(call: ResumeCall): Promise<TransportResult<ReplayResponse>>;
  openSession(
    startUrl: string,
    owner?: string,
    profile?: ProfileRef,
  ): Promise<TransportResult<{ sessionId: string; snapshot: PageSnapshot; shotId?: string }>>;
  act(call: ActCall): Promise<TransportResult<ActResult>>;
  /** La página como está ahora, sin actuar sobre ella. */
  read(
    sessionId: string,
    owner?: string,
    opts?: { shot?: boolean },
  ): Promise<TransportResult<PageSnapshot & { shotId?: string }>>;
  /** El volante: pedir ayuda, y leer quién conduce. Tomar/soltar es de la UI. */
  control(
    sessionId: string,
    op: 'get' | 'request',
    reason?: string,
    owner?: string,
  ): Promise<TransportResult<ControlView>>;
  /** Señalar un campo para que una persona lo llene. El valor nunca pasa por aquí. */
  requestSecret(
    sessionId: string,
    target: Target,
    label: string,
    owner?: string,
  ): Promise<TransportResult<{ ok: boolean }>>;
  /**
   * Escribe una credencial guardada. El servicio vuelve a comprobar el origen
   * contra la página en el instante de escribir; la respuesta no lleva valores.
   */
  fillSavedLogin?(
    sessionId: string,
    fills: { target: Target; value: string }[],
    origin: string,
    owner?: string,
    label?: string,
  ): Promise<TransportResult<{ ok: boolean; filled: number; error?: string }>>;
  /** Cierra la pestaña. Devuelve su diario crudo si el servicio llevaba uno (visit.ts lo lee). */
  closeSession(sessionId: string, owner?: string): Promise<unknown>;
}

export type TransportResult<T> = { ok: true; data: T } | TransportFailure;

/** Never thrown, always returned. `reason` is user-facing prose. */
export interface TransportFailure {
  ok: false;
  configured: boolean;
  reason: string;
}

export const NOT_CONFIGURED_REASON =
  'El servicio de navegador no está conectado en este espacio de trabajo, así que no puedo hacer trámites en sitios web todavía. Alguien de operaciones tiene que apuntarlo primero.';

export function browserServiceConfigured(): boolean {
  return Boolean(process.env.BROWSER_SERVICE_URL && process.env.BROWSER_SERVICE_TOKEN);
}

/**
 * The caller's cancellation and our own deadline both have to abort the fetch.
 * `AbortSignal.any` landed in Node 20.3; on anything older the caller's signal
 * alone is honoured rather than losing cancellation to gain a timeout.
 */
function combineSignals(signal: AbortSignal | undefined, ms: number): AbortSignal | undefined {
  const timeout = AbortSignal.timeout(ms);
  if (!signal) return timeout;
  return typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeout]) : signal;
}

function describeStatus(status: number): string {
  if (status === 401 || status === 403) {
    return 'El servicio de navegador rechazó nuestra clave. Lo más probable es que la hayan rotado; operaciones tiene que actualizarla.';
  }
  if (status === 429) {
    return 'El servicio de navegador está ocupado con otros trámites en este momento. En un minuto se puede reintentar.';
  }
  if (status === 404) {
    return 'Esa sesión de navegador ya no existe. Hay que empezar de nuevo.';
  }
  if (status === 409) {
    return 'Una persona está conduciendo esta pestaña en este momento. No actúes: espera a que te avise que terminó y vuelve a mirar la página.';
  }
  if (status >= 500) {
    return 'El servicio de navegador falló al ejecutar el trámite. Suele recuperarse solo en unos minutos.';
  }
  return `El servicio de navegador rechazó la petición (${status}).`;
}

export function createHttpTransport(logger: Logger, signal?: AbortSignal): BrowserTransport {
  async function call<T>(
    path: string,
    method: 'GET' | 'POST' | 'DELETE',
    body: unknown,
    timeoutMs: number,
    owner?: string,
  ): Promise<TransportResult<T>> {
    const base = process.env.BROWSER_SERVICE_URL;
    const token = process.env.BROWSER_SERVICE_TOKEN;
    if (!base || !token) return { ok: false, configured: false, reason: NOT_CONFIGURED_REASON };

    let response: Response;
    try {
      response = await fetch(`${base.replace(/\/+$/, '')}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json',
          ...(owner ? { 'x-cortex-owner': owner } : {}),
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: combineSignals(signal, timeoutMs),
      });
    } catch (err) {
      // The body carries decrypted credentials, so only the path travels into
      // the log -- never the payload and never the token.
      logger.warn({ err, path }, 'browser service request failed');
      return {
        ok: false,
        configured: true,
        reason: 'No pude comunicarme con el servicio de navegador. Puede estar reiniciándose.',
      };
    }

    if (!response.ok) {
      logger.error({ path, status: response.status }, 'browser service refused a request');
      return { ok: false, configured: true, reason: describeStatus(response.status) };
    }
    return { ok: true, data: (await response.json()) as T };
  }

  return {
    configured: browserServiceConfigured,
    // Generous: a real errand on a government portal is a dozen navigations,
    // several of them slow. The ceiling still has to exist so a hung site
    // cannot hold a chat turn open forever.
    replay: (c) => call<ReplayResponse>('/replay', 'POST', c, 200_000),
    // The same generous ceiling as a replay: what happens after the captcha is
    // the REST of the errand, which is most of it.
    resume: (c) =>
      call<ReplayResponse>(
        `/session/${encodeURIComponent(c.sessionId)}/continue`,
        'POST',
        { fromIndex: c.fromIndex, inputs: c.inputs ?? {} },
        200_000,
        c.owner,
      ),
    openSession: (startUrl, owner, profile) =>
      call<{ sessionId: string; snapshot: PageSnapshot; shotId?: string }>(
        '/session',
        'POST',
        { startUrl, owner, profile },
        60_000,
        owner,
      ),
    act: (c) =>
      call<ActResult>(
        `/session/${encodeURIComponent(c.sessionId)}/act`,
        'POST',
        { action: c.action, target: c.target ?? null, text: c.text ?? '', url: c.url ?? '' },
        60_000,
        c.owner,
      ),
    content: (sessionId, owner, offset = 0) =>
      call<PageContent>(
        `/session/${encodeURIComponent(sessionId)}/content?offset=${offset}`,
        'GET',
        undefined,
        30000,
        owner,
      ),
    read: (sessionId, owner, opts) =>
      call<PageSnapshot & { shotId?: string }>(
        `/session/${encodeURIComponent(sessionId)}${opts?.shot ? '?shot=1' : ''}`,
        'GET',
        undefined,
        30_000,
        owner,
      ),
    control: (sessionId, op, reason, owner) =>
      op === 'get'
        ? call<ControlView>(
            `/session/${encodeURIComponent(sessionId)}/control`,
            'GET',
            undefined,
            15_000,
            owner,
          )
        : call<ControlView>(
            `/session/${encodeURIComponent(sessionId)}/control`,
            'POST',
            { op: 'request', reason: reason ?? '' },
            15_000,
            owner,
          ),
    requestSecret: (sessionId, target, label, owner) =>
      call<{ ok: boolean }>(
        `/session/${encodeURIComponent(sessionId)}/secret-request`,
        'POST',
        { target, label },
        15_000,
        owner,
      ),
    fillSavedLogin: (sessionId, fills, origin, owner, label) =>
      call<{ ok: boolean; filled: number; error?: string }>(
        `/session/${encodeURIComponent(sessionId)}/saved-login`,
        'POST',
        { fills, origin, ...(label ? { label } : {}) },
        30_000,
        owner,
      ),
    closeSession: async (sessionId, owner) => {
      const closed = await call<{ ok: boolean; visit?: unknown }>(
        `/session/${encodeURIComponent(sessionId)}`,
        'DELETE',
        undefined,
        15_000,
        owner,
      );
      return closed.ok ? (closed.data.visit ?? null) : null;
    },
  };
}
