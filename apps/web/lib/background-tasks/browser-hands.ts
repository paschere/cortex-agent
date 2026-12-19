import type { TaskApproval } from './status';

/**
 * LA PESTAÑA PIDE MANOS EN UNA TAREA EN SEGUNDO PLANO.
 *
 * En el chat, cuando Cortex pide ayuda en la pestaña viva (un captcha, una
 * clave, un paso que no puede hacer solo) termina su turno y la persona, al
 * devolver el volante, escribe en el chat. En segundo plano no hay turno que
 * esperar: sin esto la tanda cerraba como «terminada» con la pestaña parada a
 * mitad del login, y el «ya terminé» de la persona caía en el chat como un
 * mensaje nuevo — Cortex arrancaba un segundo turno mientras la tarea creía
 * haber acabado.
 *
 * Así que pedir manos es, para la tarea, UNA PARADA MÁS: una entrada en
 * `pending_approvals` con id `browser:<sesión>` (sin fila en
 * mcp_pending_actions — no hay nada que ejecutar al aprobar). La tarea queda
 * «te necesita», la persona recibe el aviso, y cuando devuelve el volante (o
 * escribe la clave, o pulsa «Ya lo hice, sigue») la parada se responde y la
 * tarea sigue sola desde la misma pestaña.
 */

export const BROWSER_HAND_PREFIX = 'browser:';

export function browserHandId(sessionId: string): string {
  return `${BROWSER_HAND_PREFIX}${sessionId}`;
}

export function isBrowserHand(approvalId: string): boolean {
  return approvalId.startsWith(BROWSER_HAND_PREFIX);
}

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/**
 * ¿Este resultado de herramienta deja la pestaña esperando a la persona?
 * Devuelve la parada a anotar, o null.
 */
export function browserHandFrom(
  toolId: string,
  args: unknown,
  result: unknown,
): TaskApproval | null {
  if (!toolId.startsWith('browser.')) return null;
  const r = obj(result);
  if ('__error' in r || r.__queued_for_approval === true) return null;
  const a = obj(args);
  const sessionId = str(r.sessionId) || str(a.sessionId);
  if (!sessionId) return null;
  let why = '';
  if (toolId === 'browser.ask_person' && r.ok === true) why = str(r.reason) || str(a.reason);
  else if (toolId === 'browser.request_secret' && r.ok === true) {
    const label = str(r.label) || str(a.label);
    why = `Escribe ${label ? `«${label}»` : 'la clave'} directo en la página`;
  } else if (str(r.waitingForPerson)) why = str(r.waitingForPerson);
  if (!why) return null;
  return {
    id: browserHandId(sessionId),
    toolId,
    summary: `La pestaña de Cortex necesita tus manos: ${why.slice(0, 220)}`,
  };
}

/**
 * Anota la parada. Una pestaña pide manos de a una: la nueva reemplaza a la
 * anterior de la misma sesión (respondida o no), para que un segundo captcha
 * en otra tanda vuelva a parar la tarea en vez de chocar con una respuesta
 * vieja.
 */
export function withBrowserHand(list: readonly TaskApproval[], hand: TaskApproval): TaskApproval[] {
  return [...list.filter((a) => a.id !== hand.id), hand];
}

/**
 * Una parada de pestaña que nadie respondió en este tiempo ya no tiene
 * pestaña detrás (el servicio la sostiene 20 min esperando a una persona):
 * se da por no hecha y la tarea sigue para contarlo.
 */
export const BROWSER_HAND_STALE_MS = 30 * 60_000;
