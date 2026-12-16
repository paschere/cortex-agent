import { FRAME_THEME_SCRIPT } from '@/lib/apps/frame-theme';

/**
 * El script del marco de las pantallas con código (ver `lib/apps/frame-theme.ts`). Es una constante
 * sin datos de nadie y el marco no manda cookies: la ruta es pública en el middleware.
 */
export const dynamic = 'force-static';

export function GET() {
  return new Response(FRAME_THEME_SCRIPT, {
    headers: {
      'content-type': 'text/javascript; charset=utf-8',
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
    },
  });
}
