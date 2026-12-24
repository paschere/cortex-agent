import { createHash } from 'node:crypto';
import { type JobFunction, jobFunctionProfile } from '../briefing/my-day';
import { formatMoney } from '../format/display';

/**
 * WHATSAPP COMO PANTALLA PRINCIPAL DE QUIEN VIVE EN EL TELÉFONO (puro + deps).
 *
 * Un operario, un mensajero o una vendedora en la calle no abren la web: abren
 * WhatsApp. Este módulo es lo que les deja trabajar desde ahí con palabras
 * cortas, sin depender de que el modelo entienda:
 *
 *   menú · ayuda            qué puede escribir, según su función
 *   mi día · hoy            su mañana (briefing/my-day.ts)
 *   pendientes              lo que espera su decisión, cada cosa con un código
 *   aprobar K7QX            aprueba ESA cosa (o «rechazar K7QX»)
 *   registrar …             anota algo: pasa al agente con una instrucción fija
 *
 * ── POR QUÉ APROBAR CON UN CÓDIGO Y NO CON «1» ───────────────────────────────
 * «Aprobar 1» depende de una lista que pudo cambiar entre que la persona la
 * leyó y que contestó: el 1 de ahora puede ser otra cosa. El código sale de la
 * huella de lo que se mostró (id + huella + día): si la cosa cambió, el código
 * ya no existe y no se aprueba nada a ciegas. Tampoco necesita guardar estado:
 * se recalcula al leer la lista. Y vence solo al terminar el día.
 *
 * ── QUIÉN DECIDE ─────────────────────────────────────────────────────────────
 * El modelo NUNCA aprueba: estos comandos los reconoce código, a partir del
 * texto exacto que escribió la persona dueña del número vinculado, y la
 * decisión va por el mismo camino que el botón de la web (`deps.decide`), con
 * sus mismas comprobaciones de dueño, huella y permisos.
 */

export type WhatsappCommand =
  | { kind: 'menu' }
  | { kind: 'my_day' }
  | { kind: 'pending' }
  | { kind: 'decide'; decision: 'approve' | 'decline'; code: string; confirmed?: true }
  | { kind: 'register'; what: string };

/** Sin letras que se confundan al dictarlas o escribirlas (0/O, 1/I/L). */
export const APPROVAL_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const APPROVAL_CODE_LENGTH = 4;

function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[¡!¿?.,;:]+$/g, '')
    .replace(/^[¡¿]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const MENU_WORDS = new Set(['menu', 'ayuda', 'opciones', 'comandos', '?', 'help']);
const MY_DAY_WORDS = new Set(['mi dia', 'hoy', 'mi resumen', 'que tengo hoy', 'que hay hoy']);
const PENDING_WORDS = new Set([
  'pendientes',
  'mis pendientes',
  'por aprobar',
  'aprobaciones',
  'que tengo pendiente',
  'que me falta aprobar',
]);

/** Lo que escribió la persona, si es uno de los comandos; null = conversación normal. */
export function parseWhatsappCommand(raw: string): WhatsappCommand | null {
  const text = String(raw ?? '').trim();
  if (!text || text.length > 2_000) return null;
  const f = fold(text);

  if (MENU_WORDS.has(f)) return { kind: 'menu' };
  if (MY_DAY_WORDS.has(f)) return { kind: 'my_day' };
  if (PENDING_WORDS.has(f)) return { kind: 'pending' };

  const decide =
    /^(aprobar|apruebo|aprueba|rechazar|rechazo|rechaza)\s+([a-z0-9]{4})(?:\s+(si|confirmo))?$/i.exec(
      f,
    );
  if (decide) {
    const verb = (decide[1] as string).toLowerCase();
    const code = (decide[2] as string).toUpperCase();
    if ([...code].every((c) => APPROVAL_CODE_ALPHABET.includes(c)))
      return {
        kind: 'decide',
        decision: /^apr/.test(verb) ? 'approve' : 'decline',
        code,
        ...(decide[3] ? { confirmed: true as const } : {}),
      };
  }

  const reg =
    /^(registrar|registra|registro|anotar|anota|reportar|reporto|reporta)\b[\s:,-]*(.*)$/is.exec(
      text,
    );
  if (reg) return { kind: 'register', what: (reg[2] as string).trim() };

  return null;
}

/**
 * El código corto de UNA cosa pendiente, el día en que se muestra. Mismo id,
 * misma huella y mismo día → mismo código.
 */
export function approvalCode(id: string, fingerprint: string, day: string): string {
  const digest = createHash('sha256').update(`${id}|${fingerprint}|${day}`).digest();
  let out = '';
  for (let i = 0; i < APPROVAL_CODE_LENGTH; i++)
    out += APPROVAL_CODE_ALPHABET[(digest[i] as number) % APPROVAL_CODE_ALPHABET.length];
  return out;
}

/** Algo que espera la decisión de esta persona. */
export interface PendingDecision {
  /** 'approval': una acción parada (mcp_pending_actions). 'autopilot': una cosa del piloto. */
  source: 'approval' | 'autopilot';
  id: string;
  /** Lo que identifica EXACTAMENTE lo que se ejecutaría: si cambia, el código cambia. */
  fingerprint: string;
  /** Lo que se haría, en una frase legible. */
  title: string;
  /** Cuándo deja de poder aprobarse (ISO), si vence. */
  expiresAt?: string | null;
  /**
   * La plata que mueve, si la herramienta la declara y llegó tipada
   * (`security/mandate.ts › typedAmount`). Sin esto no se sabe, y no se inventa.
   */
  amount?: { value: number; currency: string } | null;
}

/**
 * Sobre esto, aprobar por WhatsApp pide una segunda palabra: «aprobar K7QX sí».
 * Un mensaje se manda sin querer, con el pulgar o desde un chat equivocado; un
 * pago grande no se aprueba así. En otra moneda que no sea pesos, siempre.
 * Rechazar nunca la pide: no mueve plata.
 */
export const WHATSAPP_CONFIRM_ABOVE_COP = 1_000_000;

export function needsConfirmation(item: PendingDecision): boolean {
  const a = item.amount;
  if (!a || !(a.value > 0)) return false;
  if (a.currency.toUpperCase() !== 'COP') return true;
  return a.value >= WHATSAPP_CONFIRM_ABOVE_COP;
}

function amountText(item: PendingDecision): string | null {
  const a = item.amount;
  return a && a.value > 0 ? formatMoney(a.value, a.currency.toUpperCase()) : null;
}

export interface CodedDecision extends PendingDecision {
  code: string;
}

/** Cuántas se muestran en un mensaje: más que esto ya no se lee en un teléfono. */
export const WHATSAPP_PENDING_MAX = 8;

export function codeDecisions(items: PendingDecision[], day: string): CodedDecision[] {
  return items.map((it) => ({ ...it, code: approvalCode(it.id, it.fingerprint, day) }));
}

export function findByCode(
  items: PendingDecision[],
  code: string,
  day: string,
): CodedDecision | null {
  const wanted = code.toUpperCase();
  return codeDecisions(items, day).find((it) => it.code === wanted) ?? null;
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

export function renderPendingList(items: PendingDecision[], day: string): string {
  if (!items.length)
    return 'No tienes nada esperando tu aprobación. Cuando algo necesite tu visto bueno te lo muestro aquí con un código.';
  const coded = codeDecisions(items, day).slice(0, WHATSAPP_PENDING_MAX);
  const lines = coded.map((it) => {
    const money = amountText(it);
    return `*${it.code}* · ${clip(it.title, 140)}${money ? ` — *${money}*` : ''}`;
  });
  const anyBig = coded.some(needsConfirmation);
  const more =
    items.length > coded.length
      ? `\n_Y ${items.length - coded.length} más: míralas en Aprobaciones en la web._`
      : '';
  const example = coded[0]?.code ?? 'K7QX';
  return [
    items.length === 1 ? 'Esto espera tu decisión:' : `Esto espera tu decisión (${items.length}):`,
    '',
    ...lines,
    more ? more.trimStart() : null,
    '',
    `Responde *aprobar ${example}* o *rechazar ${example}*. Los códigos valen sólo hoy.`,
    anyBig
      ? `Lo de ${formatMoney(WHATSAPP_CONFIRM_ABOVE_COP)} o más se aprueba con un *sí* al final: *aprobar CÓDIGO sí*.`
      : null,
  ]
    .filter((l): l is string => l !== null)
    .join('\n');
}

export function renderMenu(jobFunction: JobFunction | null, firstName: string | null): string {
  const profile = jobFunctionProfile(jobFunction);
  const register = profile.quickCommands.filter((c) => c.startsWith('registrar'));
  return [
    `Hola${firstName ? ` ${firstName}` : ''}, esto puedes escribirme:`,
    '',
    '• *mi día* — lo tuyo de hoy, en cinco líneas',
    '• *pendientes* — lo que espera tu aprobación, con un código',
    '• *aprobar CÓDIGO* o *rechazar CÓDIGO* — decides sin abrir la web',
    ...register.map((c) => `• *${c}* — lo anoto donde corresponde`),
    '',
    'O pregúntame lo que necesites, como a un compañero.',
  ].join('\n');
}

/** La instrucción con la que «registrar …» pasa al agente. */
export function registerPrompt(what: string, jobFunction: JobFunction | null): string {
  const profile = jobFunctionProfile(jobFunction);
  return [
    `La persona (función: ${profile.label}) quiere REGISTRAR esto desde WhatsApp: «${what}».`,
    'Busca el registrador o la app de la empresa donde corresponde (gastos, visitas, entregas, novedades, casos…) y créalo con lo que dijo.',
    'Si falta un dato obligatorio, pregunta SOLO ese dato, en una línea. Si no hay dónde registrarlo, dilo y sugiere a quién pedírselo.',
    'Al terminar, confirma en una línea qué quedó registrado y dónde.',
  ].join(' ');
}

export interface CommandDeps {
  /** Lo que espera su decisión, ya legible. */
  listPending: () => Promise<PendingDecision[]>;
  /** Decidir por el mismo camino que el botón de la web. */
  decide: (
    item: PendingDecision,
    decision: 'approve' | 'decline',
  ) => Promise<{ ok: boolean; message: string }>;
  /** Su «mi día», ya escrito. */
  myDay: () => Promise<string>;
}

export interface CommandContext {
  day: string;
  jobFunction: JobFunction | null;
  firstName: string | null;
}

export type CommandOutcome =
  | { handled: true; reply: string; reason: string }
  /** No es un comando que se conteste aquí; `userText` es lo que se le pasa al agente. */
  | { handled: false; userText: string };

export async function runWhatsappCommand(
  deps: CommandDeps,
  text: string,
  ctx: CommandContext,
): Promise<CommandOutcome> {
  const cmd = parseWhatsappCommand(text);
  if (!cmd) return { handled: false, userText: text };

  switch (cmd.kind) {
    case 'menu':
      return { handled: true, reply: renderMenu(ctx.jobFunction, ctx.firstName), reason: 'menu' };
    case 'my_day':
      return { handled: true, reply: await deps.myDay(), reason: 'my day' };
    case 'pending':
      return {
        handled: true,
        reply: renderPendingList(await deps.listPending(), ctx.day),
        reason: 'pending list',
      };
    case 'decide': {
      const items = await deps.listPending();
      const item = findByCode(items, cmd.code, ctx.day);
      if (!item)
        return {
          handled: true,
          reason: 'unknown code',
          reply: `No encuentro nada pendiente con el código *${cmd.code}*. Puede que ya se haya decidido, que haya cambiado o que el código sea de otro día. Escribe *pendientes* para ver los de hoy.`,
        };
      if (cmd.decision === 'approve' && !cmd.confirmed && needsConfirmation(item))
        return {
          handled: true,
          reason: 'needs confirmation',
          reply: `Esto es por *${amountText(item)}*: ${clip(item.title, 140)}.\nPara aprobarlo escribe *aprobar ${cmd.code} sí*. Si no, *rechazar ${cmd.code}*.`,
        };
      const result = await deps.decide(item, cmd.decision);
      const verb = cmd.decision === 'approve' ? 'Aprobado' : 'Rechazado';
      return {
        handled: true,
        reason: result.ok ? `decided ${cmd.decision}` : 'decision refused',
        reply: result.ok
          ? `${verb}: ${clip(item.title, 140)}.${result.message ? `\n${clip(result.message, 400)}` : ''}`
          : `No se pudo: ${clip(result.message, 300)}`,
      };
    }
    case 'register':
      if (!cmd.what)
        return {
          handled: true,
          reason: 'register needs text',
          reply:
            'Dime qué registro, en una línea. Por ejemplo: *registrar gasto 45.000 almuerzo con cliente*.',
        };
      return { handled: false, userText: registerPrompt(cmd.what, ctx.jobFunction) };
  }
}
