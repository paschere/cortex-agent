/**
 * Everything this process needs to know, read once and validated loudly.
 *
 * Same reasoning as services/whatsapp/src/config.ts: a service that boots with
 * a missing variable and only finds out when the first errand fails is the
 * worst failure mode for something that runs unattended. A missing required
 * value stops the process with a sentence naming it.
 */

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    // Not thrown as an Error: this is the last thing anybody reads in the
    // Railway deploy log, and a stack trace above it helps nobody.
    console.error(
      [
        '',
        `[cortex-browser] ${name} is not set, so this service cannot start.`,
        '  BROWSER_SERVICE_TOKEN   the shared secret, same value as in Cortex',
        '',
      ].join('\n'),
    );
    process.exit(1);
  }
  return value;
}

function number(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export interface Config {
  serviceToken: string;
  port: number;
  /** Ceiling on one whole errand. */
  runTimeoutMs: number;
  /** Ceiling on one step inside it. */
  stepTimeoutMs: number;
  /**
   * How long an interactive session (the reasoned baseline, and the benchmark)
   * may sit idle before it is swept. A leaked context is a leaked Chromium
   * tab, and a handful of those is the whole container's memory.
   */
  sessionIdleMs: number;
  /**
   * Cuánto sostiene una pestaña que quedó ESPERANDO A UNA PERSONA (un código,
   * un captcha). Por defecto lo mismo que `sessionIdleMs`; se sube cuando el
   * trámite lo corre una automatización y nadie está mirando (p. ej. 2 horas).
   * Cada pestaña sostenida ocupa un cupo de `maxConcurrent` y el perfil de la
   * persona, así que súbelo con criterio.
   */
  handoffHoldMs?: number;
  /**
   * Cuánto aguanta una pestaña VIVA que espera a una persona (pidió ayuda,
   * pidió una clave, o la persona tiene el volante). control.ts
   * (idleLifetimeMs) dice por qué: buscar el celular para un 2FA no puede
   * costar la pestaña. Al devolver el volante vuelve a `sessionIdleMs`.
   */
  helpHoldMs?: number;
  /** Hard cap on concurrent contexts, so a burst cannot exhaust the box. */
  maxConcurrent: number;
  /** Viewport every run gets, so a flow taught on one shape replays on it. */
  viewportWidth: number;
  viewportHeight: number;
  userAgent: string | null;
  /**
   * Dónde viven los perfiles Chromium persistentes, uno por organización (el
   * «computador del tenant», profiles.ts). Null = la feature no existe: sin un
   * volumen montado, un perfil «persistente» moriría con el contenedor y el
   * login que promete conservar sería mentira.
   */
  profilesDir: string | null;
  /**
   * Cuántos perfiles persistentes pueden estar ABIERTOS a la vez. Cada
   * Chromium persistente es un proceso de 150-300MB y el contenedor está
   * dimensionado en ~1GB, así que el default es deliberadamente tacaño; los
   * demás tenants esperan cerrados en disco, que es barato de reabrir.
   */
  maxProfiles: number;
}

export function loadConfig(): Config {
  return {
    serviceToken: required('BROWSER_SERVICE_TOKEN'),
    port: number('PORT', 3300),
    runTimeoutMs: number('BROWSER_RUN_TIMEOUT_MS', 180_000),
    stepTimeoutMs: number('BROWSER_STEP_TIMEOUT_MS', 20_000),
    sessionIdleMs: number('BROWSER_SESSION_IDLE_MS', 5 * 60_000),
    handoffHoldMs: number('BROWSER_HANDOFF_HOLD_MS', number('BROWSER_SESSION_IDLE_MS', 5 * 60_000)),
    helpHoldMs: number('BROWSER_HELP_HOLD_MS', 20 * 60_000),
    maxConcurrent: number('BROWSER_MAX_CONCURRENT', 3),
    // A fixed desktop viewport, and fixed matters more than the numbers. Many
    // portals collapse a form into a hamburger below ~900px, which changes
    // which controls exist; a flow taught at one width and replayed at another
    // would fail for a reason nobody could see in the step list.
    viewportWidth: number('BROWSER_VIEWPORT_WIDTH', 1366),
    viewportHeight: number('BROWSER_VIEWPORT_HEIGHT', 900),
    userAgent: process.env.BROWSER_USER_AGENT?.trim() || null,
    profilesDir: process.env.BROWSER_PROFILES_DIR?.trim() || null,
    maxProfiles: number('BROWSER_MAX_PROFILES', 2),
  };
}
