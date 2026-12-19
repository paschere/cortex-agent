import type { Target } from './types';

/**
 * LA LLAVE GUARDADA, ESCRITA SOLO EN SU CASA.
 *
 * Cortex puede entrar a un portal con la credencial que un administrador
 * guardó en el cofre, sin que el modelo vea el valor y sin pedírsela a nadie.
 * El peligro de eso tiene nombre: escribir la clave de la DIAN en una página
 * que no es la DIAN. La pestaña viva navega libre, así que entre «miré la
 * página» y «escribí la clave» puede haber una redirección, un iframe de otro
 * dominio o un enlace que cambió de destino.
 *
 * Por eso el origen se comprueba AQUÍ, en el servicio, contra la página tal
 * como está en el instante de escribir — no contra lo que creyó ver quien
 * pidió. La página principal tiene que estar en el origen de la credencial, y
 * si el campo vive en un iframe, ese iframe también. Sin excepción para
 * subdominios: `login.dian.gov.co` y `dian.gov.co` son dos llaves distintas.
 */

export function originOf(url: string): string {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return `${u.protocol}//${u.host}`.toLowerCase();
  } catch {
    return '';
  }
}

/** null si se puede escribir; si no, la frase de por qué no. */
export function savedLoginRefusal(
  pageUrl: string,
  target: Target,
  expectedOrigin: string,
): string | null {
  const expected = originOf(expectedOrigin);
  if (!expected) return 'la credencial no tiene un origen válido';
  if (originOf(pageUrl) !== expected) {
    return `la página ya no está en ${expected}; no escribo la credencial en otro sitio`;
  }
  for (const frame of target.framePath ?? []) {
    if (originOf(frame.url) !== expected) {
      return 'el campo vive en un marco de otro sitio; no escribo la credencial ahí';
    }
  }
  return null;
}
