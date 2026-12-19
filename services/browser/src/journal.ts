/**
 * EL DIARIO DE UNA PESTAÑA VIVA.
 *
 * Lo que /actividad necesita para decir en UNA frase qué hizo Cortex en un
 * sitio: dónde estuvo, cuántos pasos dio, si entró con una llave guardada, si
 * le pidió manos a una persona. Vive en el servicio porque la pestaña vive
 * aquí y cruza turnos del chat (abrir en uno, la persona ayuda, seguir en
 * otro); un conteo en el proceso de la herramienta se perdería entre turnos.
 *
 * NUNCA VALORES: ni lo escrito en un campo, ni una clave, ni el texto de la
 * página. Sitios (host), cuentas y etiquetas que ya son públicas dentro de la
 * empresa (el nombre de la llave, la razón con que se pidió ayuda).
 */

export interface Journal {
  startedAt: number;
  /** Hosts por los que pasó, en orden, sin repetir. */
  hosts: string[];
  botSteps: number;
  botFailures: number;
  /** Veces que una persona tomó el volante. */
  humanTook: number;
  /** Razones con que Cortex pidió ayuda (las últimas 3). */
  helpAsked: string[];
  /** Claves que una persona escribió directo a la página (solo cuántas). */
  secretsTyped: number;
  /** Nombres de las llaves guardadas con que entró. */
  savedLogins: string[];
}

export function createJournal(startUrl: string, now = Date.now()): Journal {
  const j: Journal = {
    startedAt: now,
    hosts: [],
    botSteps: 0,
    botFailures: 0,
    humanTook: 0,
    helpAsked: [],
    secretsTyped: 0,
    savedLogins: [],
  };
  noteUrl(j, startUrl);
  return j;
}

export function noteUrl(j: Journal, url: string): void {
  let host = '';
  try {
    const u = new URL(url);
    if (u.protocol === 'http:' || u.protocol === 'https:') host = u.host.replace(/^www\./, '');
  } catch {
    return;
  }
  if (host && !j.hosts.includes(host) && j.hosts.length < 8) j.hosts.push(host);
}

export function noteStep(j: Journal, ok: boolean, url: string): void {
  j.botSteps += 1;
  if (!ok) j.botFailures += 1;
  noteUrl(j, url);
}

export function noteHelp(j: Journal, reason: string): void {
  const r = reason.trim().slice(0, 160);
  if (!r || j.helpAsked.at(-1) === r) return;
  j.helpAsked.push(r);
  if (j.helpAsked.length > 3) j.helpAsked.shift();
}

export function noteSavedLogin(j: Journal, label: string): void {
  const l = label.trim().slice(0, 80);
  if (l && !j.savedLogins.includes(l)) j.savedLogins.push(l);
}

/** Lo que sale del servicio al cerrar: el diario con su duración. */
export function closeJournal(j: Journal, now = Date.now()): Journal & { minutes: number } {
  return { ...j, minutes: Math.max(0, Math.round((now - j.startedAt) / 60_000)) };
}
