import type { PageSnapshot, SnapshotEntry } from './types';

/**
 * LOS DOS FRENOS DE LA PESTAÑA VIVA: el captcha y el atasco.
 *
 * Funciones puras sobre la vista de la página, sin red ni navegador, para que
 * se puedan fijar en un test. live.ts las aplica en cada gesto.
 *
 * ===========================================================================
 * EL CAPTCHA NO SE DEJA A LA MEMORIA DEL MODELO
 * ===========================================================================
 * Antes, que Cortex le pidiera ayuda a la persona frente a un «no soy un
 * robot» dependía de que el modelo lo notara entre cuarenta elementos. A veces
 * no lo notaba e intentaba hacerle clic — inútil, y además va contra la regla
 * de la casa: un captcha lo resuelve una persona, nunca Cortex. Ahora la vista
 * lo detecta (los widgets viven en iframes de dominios conocidos, y las
 * pantallas de espera de Cloudflare dicen siempre lo mismo), la herramienta
 * levanta la mano SOLA y se niega a tocar un elemento que vive dentro del
 * captcha.
 *
 * ===========================================================================
 * EL ATASCO SE CUENTA, NO SE INTUYE
 * ===========================================================================
 * Un clic que no hace nada, repetido diez veces, es lo que una persona ve
 * como «Cortex está dando vueltas». Cada gesto que debía mover la página se
 * compara con la huella de la página anterior; si no cambió (o falló), suma.
 * A los STALL_WARN el modelo recibe «no insistas»; a los STALL_ASK la mano se
 * levanta sola y la persona ve por qué.
 */

/** Dominios de los widgets cuyo único propósito es preguntar si eres persona. */
const CHALLENGE_FRAME =
  /(recaptcha|hcaptcha\.com|challenges\.cloudflare\.com|turnstile|arkoselabs|funcaptcha|geetest|captcha-delivery\.com|perimeterx|px-captcha)/i;

/**
 * Las pantallas de espera anti-bots: título o primera línea. Estrecho a
 * propósito — «captcha» suelto aparece en mensajes del propio portal
 * («captcha incorrecto») que sí son trabajo del modelo leer.
 */
const CHALLENGE_TITLE =
  /^(just a moment|un momento|attention required|access denied|verifying you are human|checking your browser)/i;
const CHALLENGE_TEXT =
  /(verify(ing)? (that )?you are (a )?human|verifica(ndo)? que (eres|seas) (un )?humano|checking (if the site connection is secure|your browser)|press (&|and) hold|i'?m not a robot|no soy un robot|complete the security check)/i;

export interface Challenge {
  /** captcha: un widget en la página; interstitial: la página entera es la verificación. */
  kind: 'captcha' | 'interstitial';
  /** Lo que la persona lee en la tarjeta. */
  reason: string;
}

/**
 * Un control que vive dentro del iframe de un captcha: la casilla, el botón
 * «Verificar», la cuadrícula de imágenes. Los ENLACES no cuentan: el sello
 * invisible de reCAPTCHA v3 que muchos logins llevan en una esquina trae
 * «Privacidad» y «Términos», y contarlos haría de cada login un captcha.
 */
export function isChallengeElement(el: SnapshotEntry): boolean {
  if (el.role === 'link') return false;
  return el.targets.some((t) => (t.framePath ?? []).some((f) => CHALLENGE_FRAME.test(f.url)));
}

export function challengeIn(snapshot: PageSnapshot): Challenge | null {
  const head = snapshot.text.slice(0, 600);
  if (CHALLENGE_TITLE.test(snapshot.title.trim()) || /^(just a moment|un momento)/i.test(head)) {
    return {
      kind: 'interstitial',
      reason:
        'El sitio está verificando que eres una persona. Si te muestra una casilla o un reto, resuélvelo y devuélveme el control.',
    };
  }
  if (snapshot.elements.some(isChallengeElement) || CHALLENGE_TEXT.test(head)) {
    return {
      kind: 'captcha',
      reason:
        'Hay una verificación «no soy un robot» en la página. Resuélvela tú y devuélveme el control para seguir.',
    };
  }
  return null;
}

/**
 * La huella de una página: dónde está, qué dice y qué valores tienen sus
 * campos. Si un gesto no la cambia, el gesto no hizo nada visible.
 */
export function pageFingerprint(snapshot: PageSnapshot): string {
  const fields = snapshot.elements
    .slice(0, 80)
    .map((e) => `${e.role}:${e.name}=${e.value ?? ''}${e.disabled ? '!' : ''}`)
    .join('|');
  return `${snapshot.url}\n${snapshot.title}\n${snapshot.alerts.join('|')}\n${snapshot.text.slice(0, 3000)}\n${fields}`;
}

export const STALL_WARN = 3;
export const STALL_ASK = 5;

/** Gestos que no tienen por qué cambiar lo que la vista ve. Ni suman ni reinician. */
const NEUTRAL = new Set(['wait', 'scroll', 'select_text', 'copy', 'copy_selection']);

interface StallEntry {
  fingerprint: string;
  count: number;
  at: number;
}

/**
 * Memoria corta por pestaña. Vive en el proceso: un turno del chat corre en
 * una sola invocación, que es exactamente la ventana en la que un modelo
 * puede repetir el mismo clic diez veces. Si el proceso se recicla, el conteo
 * vuelve a cero — un freno que a veces llega tarde, nunca uno que frena de más.
 */
export class StallTracker {
  private readonly entries = new Map<string, StallEntry>();

  constructor(
    private readonly ttlMs = 30 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Lo que la pestaña mostraba antes del gesto (la mirada fresca de act). */
  seen(sessionId: string, snapshot: PageSnapshot): void {
    this.prune();
    const fp = pageFingerprint(snapshot);
    const prev = this.entries.get(sessionId);
    if (!prev || prev.fingerprint !== fp) {
      this.entries.set(sessionId, { fingerprint: fp, count: 0, at: this.now() });
    }
  }

  /**
   * Cuenta el gesto. Devuelve cuántos gestos seguidos van sin mover la página
   * (0 = avanzó).
   */
  record(sessionId: string, action: string, ok: boolean, after: PageSnapshot): number {
    this.prune();
    const fp = pageFingerprint(after);
    const prev = this.entries.get(sessionId);
    if (NEUTRAL.has(action)) {
      if (!prev) this.entries.set(sessionId, { fingerprint: fp, count: 0, at: this.now() });
      return prev?.count ?? 0;
    }
    const stuck = !ok || (prev !== undefined && prev.fingerprint === fp);
    const count = stuck ? (prev?.count ?? 0) + 1 : 0;
    this.entries.set(sessionId, { fingerprint: fp, count, at: this.now() });
    return count;
  }

  /** La persona intervino o la pestaña se cerró: se empieza de cero. */
  reset(sessionId: string): void {
    this.entries.delete(sessionId);
  }

  private prune(): void {
    const cutoff = this.now() - this.ttlMs;
    for (const [id, e] of this.entries) if (e.at < cutoff) this.entries.delete(id);
  }
}

/** Lo que el modelo lee cuando va atascado. */
export function stallMessage(count: number): string | null {
  if (count >= STALL_ASK) {
    return `Llevas ${count} pasos seguidos sin que la página avance. Ya le pedí ayuda a la persona en la pantalla: termina tu turno, dile en una frase qué intentabas y qué no funcionó, y espera.`;
  }
  if (count >= STALL_WARN) {
    return `Llevas ${count} pasos seguidos sin que la página cambie. No repitas el mismo gesto: lee la página con browser.read_page, prueba otro camino (otro botón, otra URL, la tecla Enter) o pide ayuda con browser.ask_person.`;
  }
  return null;
}

/**
 * La mano se levanta sola UNA vez por página. Un reCAPTCHA resuelto sigue en
 * la página (la casilla queda marcada dentro del mismo iframe), así que sin
 * esto la persona devolvería el control y Cortex se lo volvería a pedir por
 * el mismo captcha que ya resolvió. En otra URL, sí se vuelve a pedir.
 */
export class RaisedHands {
  private readonly raised = new Map<string, number>();

  constructor(
    private readonly ttlMs = 30 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** true si es la primera vez que esta pestaña pide ayuda por esta página. */
  first(sessionId: string, url: string): boolean {
    const cutoff = this.now() - this.ttlMs;
    for (const [k, at] of this.raised) if (at < cutoff) this.raised.delete(k);
    const key = `${sessionId}\n${pageKey(url)}`;
    if (this.raised.has(key)) return false;
    this.raised.set(key, this.now());
    return true;
  }

  forget(sessionId: string): void {
    for (const k of this.raised.keys()) if (k.startsWith(`${sessionId}\n`)) this.raised.delete(k);
  }
}

function pageKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`;
  } catch {
    return url;
  }
}

export const STALL_ASK_REASON =
  'No logro avanzar en esta página: intenté varias veces y no cambia. Toma el control y hazlo tú, o dime qué hacer en el chat.';
