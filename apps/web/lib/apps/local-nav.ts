import { WORKSPACE_QUERY } from '@/lib/workspace-context';

/**
 * PASAR DE UNA PANTALLA CON CÓDIGO A OTRA SIN VOLVER A PEDIR LA APP.
 *
 * Todas las pantallas con código comparten el mismo marco (menú, cabecera, avisos) y cada una vive
 * en su iframe: cambiar de una a otra es cambiar cuál iframe se ve. El servidor no hace falta —
 * quién ve cada pantalla lo siguen decidiendo las rutas del marco y del SDK en cada petición.
 * Aquí, la parte pura: si una dirección es de una de esas pantallas, y con qué dirección queda.
 */

/** La pantalla a la que apunta `pathname` dentro de `base`, o null. */
export function screenOfPath(base: string, pathname: string | null | undefined): string | null {
  if (!pathname?.startsWith(`${base}/`)) return null;
  const rest = pathname.slice(base.length + 1).replace(/\/$/, '');
  if (!rest || rest.includes('/')) return null;
  try {
    return decodeURIComponent(rest);
  } catch {
    return null;
  }
}

/**
 * La dirección a poner en el navegador si `href` abre una de `screens` sin ir al servidor; null =
 * que navegue como siempre. Conserva la empresa de la pestaña (`?workspace=`).
 */
export function localTarget(
  base: string,
  href: string,
  screens: readonly string[],
  here: { origin: string; search: string },
): { screen: string; href: string } | null {
  let url: URL;
  try {
    url = new URL(href, here.origin);
  } catch {
    return null;
  }
  if (url.origin !== here.origin) return null;
  const screen = screenOfPath(base, url.pathname);
  if (!screen || !screens.includes(screen)) return null;
  const workspace = new URLSearchParams(here.search).get(WORKSPACE_QUERY);
  if (workspace !== null && !url.searchParams.has(WORKSPACE_QUERY))
    url.searchParams.set(WORKSPACE_QUERY, workspace);
  return { screen, href: `${url.pathname}${url.search}${url.hash}` };
}
