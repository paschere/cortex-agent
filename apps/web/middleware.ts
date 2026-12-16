import { type NextRequest, NextResponse } from 'next/server';
import {
  canonicalWorkspaceLocation,
  requestWorkspaceId,
  workspaceRequestHeaders,
} from './lib/workspace-context';

const PUBLIC_PATHS = [
  // The landing page. Safe to list even though every path starts with '/',
  // because isPublic() only matches a prefix at a segment boundary: the root
  // matches itself via `pathname === '/'`, and the nested test becomes
  // `startsWith('//')`, which nothing satisfies. app/page.tsx decides what to
  // render — signed-in visitors are still sent to /chat (or /onboarding) from there.
  '/',
  // Landing comercial dedicada y sus archivos.
  '/imagroup',
  '/login',
  // SaaS auth surface: signup, password recovery and the post-password 2FA
  // challenge all run without a full session cookie.
  '/signup',
  '/forgot-password',
  '/reset-password',
  '/two-factor',
  // El enlace del correo de invitación. Quien lo abre muchas veces NO tiene
  // cuenta todavía, y la página tiene que decirle quién lo invitó y dejarle
  // crearla con el correo ya puesto; con la sesión obligatoria rebotaba a /login
  // sin explicar nada. La página lee la invitación por su id (aleatorio, que es
  // la credencial; ver lib/team/invitation-landing.ts) y aceptar o rechazar va
  // por /api/invitations/<id>/respond, que SÍ exige sesión.
  '/accept-invitation',
  '/api/auth',
  '/_next',
  '/favicon.ico',
  // OAuth 2.1 authorization server + discovery for the MCP connector. These
  // endpoints are bearer-only / public metadata; the authorize route enforces
  // its own session check and redirects to /login when needed.
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-authorization-server',
  '/api/oauth',
  // Cortex en tu Chrome (0227): la extensión habla aquí con su token de
  // dispositivo (Authorization: Bearer cbd_…), sin cookie. Cada ruta lo
  // verifica contra el hash guardado y rechaza con 401 lo demás; el token no
  // vale en ninguna otra ruta de la app (todas exigen la sesión).
  '/api/extension',
  // The MCP endpoint authenticates with an OAuth bearer token (no better-auth
  // session cookie), so it must bypass the session-cookie redirect. It enforces
  // its own bearer validation and returns 401 + WWW-Authenticate when missing.
  // '/mcp' is the canonical public URL (rewritten to /api/mcp in next.config).
  '/api/mcp',
  '/mcp',
  // Inngest Cloud calls this to sync/invoke functions; it authenticates with
  // the INNGEST_SIGNING_KEY, not a session cookie.
  '/api/inngest',
  // El worker de pg-boss (services/jobs en Railway) ejecuta los trabajos
  // llamando aquí con un bearer JOBS_SECRET comparado en tiempo constante —
  // es un servicio, no un navegador, así que no tiene cookie de sesión. Sin
  // JOBS_SECRET configurado, la ruta responde 404 a todo.
  '/api/jobs/run',
  // Los blobs de app_files se autorizan por su propio token HMAC de vida
  // corta (Deepgram baja el audio desde afuera, sin cookie) — el mismo
  // trato que /api/files/presentation y por la misma razón.
  '/api/files/blob',
  // Google Chat posts events here signed with a Bearer JWT from
  // chat@system.gserviceaccount.com — no session cookie exists. The route
  // verifies that signature itself and rejects anything unsigned.
  '/api/chat-app',
  // Linear POSTs issue events here signed with an HMAC-SHA256
  // `Linear-Signature` header — no session cookie exists. The route verifies
  // that signature against the raw body itself and rejects anything unsigned,
  // stale or unconfigured.
  '/api/webhooks',
  // The WhatsApp bridge (services/whatsapp on Railway) posts here with a
  // shared bearer token compared in constant time — it is a service, not a
  // browser, so it has no session cookie. ONLY the /bridge subtree is public;
  // the screens' own endpoints under /api/whatsapp stay behind the session.
  // Without WHATSAPP_BRIDGE_TOKEN set, every one of these routes refuses.
  '/api/whatsapp/bridge',
  // El bot de reuniones (services/meet-bot en Railway) llama aquí con
  // MEET_SERVICE_TOKEN, sin cookie: piensa la respuesta hablada y archiva el
  // transcript al colgar. Un POST sin sesión caía en 307 → /login, y /login
  // no acepta POST (405). Cortex oía «Oye, Cortex» y se quedaba mudo.
  '/api/meetings/live/voice-answer',
  '/api/meetings/live/archive',
  '/api/meetings/live/visual',
  // Brand assets fetched by external services that have no session: Google
  // Chat renders the app avatar from /icon.png, and link unfurls hit these
  // too. They are public images by nature.
  '/icon.png',
  '/apple-icon.png',
  // Los assets 3D de la landing (el humano de partículas del hero). La
  // landing es pública; sin esta línea el GLB rebotaba a /login y el hero
  // caía siempre al respaldo procedural.
  '/models',
  // Presentation PDFs are authorized by their own unguessable, expiring token
  // (the link is opened from Claude/email where no cookie exists — see the
  // route's header comment for the trade-off).
  '/api/files/presentation',
  // El enlace de un informe compartido, con la misma postura que el de la
  // presentación: se abre desde WhatsApp u Outlook, sin cookie, y el token es
  // la credencial. Faltaba en esta lista desde la 0079 — el enlace rebotaba a
  // /login para cualquiera que no fuera del equipo, que era todo su público.
  '/api/files/report',
  // Vistas compartidas (migración 0156): la página por token y sus dos
  // endpoints — desbloquear con contraseña y enviar un formulario. Cada uno
  // valida el token (y la cookie de desbloqueo cuando la vista la pide); ver
  // lib/views/public.ts. El resto de /api/views sigue detrás de la sesión.
  '/v',
  '/api/views/public',
  // Cotizaciones compartidas (migración 0182): la página por token donde el
  // cliente ve la cotización con la marca de la empresa y la acepta, y sus
  // endpoints — el PDF, el logo y «Aceptar cotización». Cada uno valida el
  // token (lib/sales/public.ts); el resto de /ventas y /api/sales sigue
  // detrás de la sesión.
  '/cotizacion',
  '/api/sales/public',
  // Encuestas de satisfacción (migración 0193): la página por token donde el
  // cliente califica de 0 a 10 y su endpoint para responder. Cada uno valida
  // el token (lib/crm/public.ts); el resto de /comercial y /api/crm sigue
  // detrás de la sesión.
  '/encuesta',
  '/api/crm/public',
  // Informe para socios compartido (migración 0191): la página por token, su
  // PDF, su logo y el desbloqueo con contraseña. Cada uno valida el token (y la
  // cookie de desbloqueo cuando el informe la pide); ver lib/board/public.ts.
  // El resto de /informe-socios y /api/board sigue detrás de la sesión.
  '/informe',
  '/api/board/public',
  // Repetición compartida de una tarea (0226): la página por token y sus capturas.
  // El token (192 bits, sólo su hash en la base) es la credencial; ver
  // lib/task-share/public.ts. Sólo lectura.
  '/r',
  // La hoja de estilos de informes y gráficas (app/report.css/route.ts): la
  // carga el layout raíz en TODAS las páginas, también las públicas — una
  // vista compartida o la landing la pedían sin cookie y rebotaban a /login.
  // Es CSS, sin datos.
  '/report.css',
  // Los textos legales (0188): política de tratamiento de datos (Ley 1581),
  // privacidad, términos y cookies. Tienen que leerse ANTES de tener cuenta —
  // la casilla del registro los enlaza — y son públicos por naturaleza. Sólo
  // las páginas: /api/legal sigue detrás de la sesión.
  '/privacidad',
  '/terminos',
  '/cookies',
  '/tratamiento-de-datos',
  // Cobro (migración 0187). Wompi avisa sin cookie: la ruta verifica la firma
  // SHA256 con WOMPI_EVENTS_SECRET y rechaza todo lo que no la trae. SÓLO el
  // aviso es público; el checkout y /plan siguen detrás de la sesión.
  '/api/billing/wompi/webhook',
  // «Pide tu acceso» (SIGNUP_MODE=request): la página pública y el endpoint
  // que la guarda. El endpoint responde 404 en cualquier otro modo.
  '/acceso',
  '/api/access-requests',
  // El formulario público de PQRS (migración 0195): la página por token y su
  // endpoint para radicar. El token ES la credencial (lib/compliance/public.ts);
  // el resto de /cumplimiento y de /api/pqrs sigue detrás de la sesión.
  '/pqrs',
  '/api/pqrs/public',
  // Aplicaciones para usuarios externos (migración 0209): la entrada por código,
  // las pantallas, el manifiesto, los íconos y el service worker de CADA app
  // cuelgan de /a/<app>, y sus rutas de datos de /api/apps/public. Quien entra no
  // tiene cookie de better-auth: la puerta real es `openApp` (lib/apps/access.ts),
  // que resuelve la sesión de Cortex o la cookie propia de la app y entrega el
  // rol GUARDADO. El resto de /api/apps (y /apps) sigue detrás de la sesión.
  '/a',
  '/api/apps/public',
];

interface SessionPayload {
  user?: { id: string; email: string };
}

// better-auth names the session cookie `better-auth.session_token`
// (prefixed with `__Secure-` when served over https).
const SESSION_COOKIE_RE = /(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=/;

/**
 * A public path matches itself and anything nested under it — but only at a
 * SEGMENT boundary. Plain `startsWith` made `/mcp` swallow `/mcp-tokens`, which
 * then skipped the session check entirely and rendered the authenticated layout
 * with no user: a 500 for signed-out visitors instead of a redirect to /login.
 * Any future `/mcp…` or `/login…` route would have inherited the same hole.
 */
function isPublic(pathname: string): boolean {
  return (
    PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`)) ||
    CODE_HOOK_RE.test(pathname) ||
    CODE_BUNDLE_RE.test(pathname) ||
    // El script del marco: una constante sin datos (lib/apps/frame-theme.ts).
    pathname === '/api/apps/code/marco.js'
  );
}

/**
 * Funciones de servidor de las apps con código (0244). Webhook de entrada:
 * POST /api/apps/<id>/code/hooks/<función> con su propio token (Bearer, guardado
 * con hash); y el SDK al que vuelve una función en ejecución:
 * POST /api/apps/code/fn-sdk con un token HMAC de 5 minutos. Ninguna lleva
 * cookie; cada ruta verifica la suya y rechaza lo demás.
 */
const CODE_HOOK_RE =
  /^\/api\/apps\/(?:[0-9a-f-]{36}\/code\/hooks\/[a-z][a-z0-9_]{1,47}|code\/fn-sdk)$/;

/**
 * El código de una pantalla con código, como archivo cacheable: el iframe tiene origen nulo y
 * sus peticiones no llevan cookie. Sin sesión; la llave es el uuid de la compilación (ver la
 * ruta). Solo `<uuid>/<pantalla>.js|css`.
 */
const CODE_BUNDLE_RE =
  /^\/api\/apps\/code\/bundle\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[a-zA-Z0-9_-]{1,64}\.(?:js|css)$/i;

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const requestHeaders = workspaceRequestHeaders(req.nextUrl, req.headers);
  if (isPublic(pathname)) {
    return NextResponse.next({ request: { headers: requestHeaders } });
  }

  const cookie = req.headers.get('cookie') ?? '';

  // No session cookie at all → definitely signed out. Redirect early.
  if (!SESSION_COOKIE_RE.test(cookie)) {
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('next', `${pathname}${req.nextUrl.search}`);
    return NextResponse.redirect(url);
  }

  // Resolve a tab's inherited context before rendering a Flight response.
  // Redirecting from requireSession during a cross-layout client navigation
  // can leave Next with the previous route's payload and an empty document.
  // This only pins the URL: requireSession still validates membership.
  const workspace = requestWorkspaceId(requestHeaders);
  const canonical =
    workspace !== null ? canonicalWorkspaceLocation(requestHeaders, workspace) : null;
  if (req.method === 'GET' && canonical) {
    return NextResponse.redirect(new URL(canonical, req.url));
  }

  // A cookie is present. Validate it, but FAIL OPEN: if the check is slow,
  // errors, or times out (common during dev cold-compiles), let the request
  // through. Every protected page/route also calls requireSession() server-side,
  // which is the real gate — so failing open here can't leak data, it only
  // avoids bouncing a validly-signed-in user to /login on a transient hiccup.
  try {
    const res = await fetch(`${req.nextUrl.origin}/api/auth/get-session`, {
      headers: { cookie },
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const session = (await res.json()) as SessionPayload | null;
      // Definitive answer: the cookie exists but is invalid/expired → sign out.
      if (!session?.user) {
        const url = req.nextUrl.clone();
        url.pathname = '/login';
        url.searchParams.set('next', `${pathname}${req.nextUrl.search}`);
        return NextResponse.redirect(url);
      }
    }
    // Non-OK response → can't conclude; fail open.
  } catch {
    // Timeout / network error → fail open; requireSession() enforces auth.
  }

  return NextResponse.next({ request: { headers: requestHeaders } });
}

/**
 * LO QUE EL NAVEGADOR PIDE ANTES DE QUE HAYA NADIE DENTRO.
 *
 * ===========================================================================
 * EL FALLO QUE ESTO ARREGLA, Y POR QUÉ NO SE VEÍA
 * ===========================================================================
 * Recién desplegada la aplicación instalable, en producción:
 *
 *     GET /manifest.webmanifest  →  307  →  /login?next=%2Fmanifest.webmanifest
 *     GET /icon-512.png          →  307
 *
 * El filtro excluía `_next/static`, `_next/image` y `favicon.ico`, y ninguno de
 * los archivos que hacen que una aplicación se pueda instalar. Consecuencias, y
 * las tres son silenciosas:
 *
 *   NO APARECE EL BOTÓN DE INSTALAR. Un navegador que no puede leer el
 *   manifiesto no ofrece instalar nada, y no dice por qué.
 *
 *   EL SERVICE WORKER NO SE REGISTRA. La especificación prohíbe registrar uno
 *   servido tras una redirección, así que `register('/sw.js')` falla — y falla
 *   dentro del `catch` que se traga el error a propósito, porque un fallo ahí
 *   no debía costarle nada a nadie.
 *
 *   EL ICONO DE APPLE TAMPOCO CARGA, así que en un iPhone quedaría una captura
 *   de la página como icono.
 *
 * El único síntoma de todo eso es un botón que no sale. Nadie reporta eso.
 *
 * ===========================================================================
 * SE ENUMERAN, NO SE COMODINEA
 * ===========================================================================
 * Sería más corto excluir `[^/]+\.png$`. No se hace: este filtro es lo único
 * que hay entre una petición y una pantalla con la cartera de una empresa
 * dentro, y un comodín aquí es un agujero que nadie va a releer. Se nombran los
 * archivos, uno a uno, y `lib/pwa.test.ts` comprueba que TODO lo que el
 * manifiesto declara esté en esta lista — que es lo que impide que el próximo
 * icono nuevo vuelva a caer detrás del login sin que nadie se entere.
 */
/**
 * Y VA TODO EN UNA CADENA LITERAL, AUNQUE SE LEA PEOR.
 *
 * La primera versión sacaba los nombres a una constante y la interpolaba, que
 * es bastante más legible y NO COMPILA: Next lee este `matcher` en tiempo de
 * build SIN EJECUTAR EL MÓDULO, así que un valor calculado le llega vacío y el
 * build muere con «Invalid segment configuration export detected». No hay una
 * forma bonita de escribir esto — hay una que funciona.
 */
export const config = {
  matcher: [
    '/((?!_next/static|_next/image|manifest\\.webmanifest|sw\\.js|sin-conexion\\.html|icon\\.svg|icon-192\\.png|icon-512\\.png|icon-maskable-512\\.png|apple-touch-icon\\.png|favicon\\.ico).*)',
  ],
};
