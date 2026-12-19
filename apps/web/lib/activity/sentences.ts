import { toolLabel } from '../tool-labels';
import { detailOf, people, str } from './detail';
import type { ActivityEvent, ActivityGroup, ActivityHow } from './types';

/**
 * DE UNA FILA DE AUDITORÍA A UNA FRASE.
 *
 * «Envié un correo a ana@x.com», «Anoté una fila en Vuelos», «Archivé la vista
 * Ventas». Se arma con lo que la fila guarda en `metadata.detail` (entrada y
 * resultado recortados y sin secretos) y, cuando una herramienta no tiene frase
 * propia, con su etiqueta de `tool-labels.ts` puesta en pasado y en primera
 * persona. Nunca se muestra un valor que `sanitizeForAudit` tapó.
 */

export interface Described {
  text: string;
  group: ActivityGroup;
  /**
   * Para juntar filas seguidas que dicen lo mismo («Anoté 3 filas en Vuelos»):
   * misma clave = misma frase en plural. `null` = no se junta.
   */
  collapse: { key: string; build: (n: number) => string } | null;
}

// --- Verbos: etiqueta en infinitivo -> primera persona del pasado -------------

const IRREGULAR: Record<string, string> = {
  hacer: 'Hice',
  poner: 'Puse',
  decir: 'Dije',
  dar: 'Di',
  ver: 'Vi',
  traer: 'Traje',
  ir: 'Fui',
  leer: 'Leí',
};

/** «Crear una vista» -> «Creé una vista». Si no empieza con verbo, «Usé: …». */
export function pastFirstPerson(label: string): string {
  const [first = '', ...rest] = label.trim().split(/\s+/);
  const lower = first.toLowerCase();
  const tail = rest.length ? ` ${rest.join(' ')}` : '';
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  if (IRREGULAR[lower]) return `${IRREGULAR[lower]}${tail}`;
  if (/^[a-záéíóúñ]{3,}(ar|er|ir)$/.test(lower)) {
    const stem = lower.slice(0, -2);
    const end = lower.slice(-2);
    let out: string;
    if (end === 'ar') {
      if (stem.endsWith('c')) out = `${stem.slice(0, -1)}qué`;
      else if (stem.endsWith('g')) out = `${stem}ué`;
      else if (stem.endsWith('z')) out = `${stem.slice(0, -1)}cé`;
      else out = `${stem}é`;
    } else out = `${stem}í`;
    return `${cap(out)}${tail}`;
  }
  return `Usé: ${label}`;
}

// --- Sentencias propias --------------------------------------------------------

type Builder = (ctx: {
  input: Record<string, unknown>;
  result: Record<string, unknown>;
  failed: boolean;
}) => Described | null;

const plain = (text: string, group: ActivityGroup): Described => ({
  text,
  group,
  collapse: null,
});

const quoted = (v: unknown, max = 60): string => {
  const s = str(v, max);
  return s ? `«${s}»` : '';
};

function clientSuffix(input: Record<string, unknown>): string {
  const c = str(input.client, 40) ?? str(input.clientName, 40);
  return c ? ` (cliente ${c})` : '';
}

const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const plural = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;

/**
 * Una visita de la pestaña viva en una frase: dónde, cuánto, con qué llave y
 * qué hizo la persona. «Navegué en dian.gov.co: 14 pasos · entré con la llave
 * «DIAN» · resolviste 1 verificación · 12 min».
 */
export function visitSentence(input: Record<string, unknown>, result: Record<string, unknown>) {
  const hostList = Array.isArray(result.hosts)
    ? result.hosts.filter((h): h is string => typeof h === 'string')
    : Array.isArray((result.hosts as { items?: unknown })?.items)
      ? ((result.hosts as { items: unknown[] }).items.filter(
          (h) => typeof h === 'string',
        ) as string[])
      : [];
  const where =
    hostList.length === 0
      ? 'un sitio'
      : hostList.length <= 2
        ? hostList.join(' y ')
        : `${hostList[0]} y ${hostList.length - 1} sitios más`;
  const parts: string[] = [];
  const steps = n(result.botSteps);
  const failed = n(result.botFailures);
  if (steps > 0) {
    parts.push(`${plural(steps, 'paso', 'pasos')}${failed > 0 ? ` (${failed} sin éxito)` : ''}`);
  }
  const logins = Array.isArray(result.savedLogins)
    ? result.savedLogins.filter((l): l is string => typeof l === 'string')
    : [];
  if (logins.length > 0) parts.push(`entré con la llave «${str(logins[0], 40)}»`);
  const typed = n(result.secretsTyped);
  if (typed > 0) parts.push(`escribiste ${plural(typed, 'clave', 'claves')} directo en la página`);
  const took = n(result.humanTook);
  if (took > 0) parts.push(`tomaste el control ${took === 1 ? 'una vez' : `${took} veces`}`);
  const minutes = n(result.minutes);
  if (minutes > 0) parts.push(`${minutes} min`);
  const stopped = input.closedBy === 'person' ? ' (la detuviste tú)' : '';
  return `Navegué en ${where}${stopped}${parts.length ? `: ${parts.join(' · ')}` : ''}`;
}

const BUILDERS: Record<string, Builder> = {
  browser_visit: ({ input, result }) => plain(visitSentence(input, result), 'web'),
  gmail_send_message: ({ input }) => {
    const to = people(input.to);
    const subject = quoted(input.subject);
    return plain(
      `Envié un correo${to ? ` a ${to}` : ''}${clientSuffix(input)}${subject ? ` — ${subject}` : ''}`,
      'email',
    );
  },
  gmail_send_draft: () => plain('Envié un correo que tenía redactado', 'email'),
  outlook_send_draft: ({ result }) => {
    const to = str(result.to, 60);
    return plain(`Envié un correo${to ? ` a ${to}` : ''}`, 'email');
  },
  outlook_send_message: ({ input }) => {
    const to = people(input.to);
    return plain(`Envié un correo${to ? ` a ${to}` : ''}${clientSuffix(input)}`, 'email');
  },
  gmail_draft: ({ input }) => {
    const to = people(input.to);
    return plain(`Dejé un borrador de correo${to ? ` para ${to}` : ''}`, 'email');
  },
  sales_quote_send: ({ input }) => {
    const to = people(input.to);
    return plain(`Mandé una cotización${to ? ` a ${to}` : ' por correo'}`, 'email');
  },
  board_send: () => plain('Mandé el informe para socios por correo', 'email'),
  whatsapp_reply: () => plain('Respondí un mensaje de WhatsApp', 'message'),
  whatsapp_group_send: ({ input }) => {
    const g = quoted(input.group, 40);
    return plain(`Escribí en el grupo de WhatsApp${g ? ` ${g}` : ''}`, 'message');
  },
  gcal_create_event: ({ input }) => {
    const s = quoted(input.summary);
    return plain(`Creé el evento${s ? ` ${s}` : ''} en el calendario`, 'calendar');
  },
  gsheets_append_row: () => plain('Agregué una fila a una hoja de cálculo', 'rows'),
  trackers_upsert: ({ input, result }) => {
    const tracker = result.tracker as Record<string, unknown> | undefined;
    const name = str(tracker?.name, 50) ?? str(input.tracker, 50) ?? 'una tabla';
    const created = result.created === true || (result.created === undefined && !input.rowId);
    if (created) {
      return {
        text: `Anoté una fila en ${name}`,
        group: 'rows',
        collapse: {
          key: `rows:create:${name}`,
          build: (n) => (n === 1 ? `Anoté una fila en ${name}` : `Anoté ${n} filas en ${name}`),
        },
      };
    }
    const row = result.row as Record<string, unknown> | undefined;
    const label = quoted(row?.label ?? input.label);
    return {
      text: `Actualicé${label ? ` la fila ${label}` : ' una fila'} en ${name}`,
      group: 'rows',
      collapse: {
        key: `rows:update:${name}`,
        build: (n) =>
          n === 1
            ? `Actualicé${label ? ` la fila ${label}` : ' una fila'} en ${name}`
            : `Actualicé ${n} filas en ${name}`,
      },
    };
  },
  trackers_upsert_many: ({ input, result }) => {
    const tracker = result.tracker as Record<string, unknown> | undefined;
    const name = str(tracker?.name, 50) ?? str(input.tracker, 50) ?? 'una tabla';
    const made = typeof result.created === 'number' ? result.created : 0;
    const changed = typeof result.updated === 'number' ? result.updated : 0;
    const n = made + changed;
    return plain(n === 1 ? `Anoté una fila en ${name}` : `Anoté ${n} filas en ${name}`, 'rows');
  },
  trackers_write_back_sheet: ({ input }) =>
    plain(`Escribí un cambio en la hoja de ${str(input.tracker, 50) ?? 'una tabla'}`, 'rows'),
  trackers_set_sheet_writeback: ({ input }) =>
    plain(
      `${input.enabled ? 'Permití' : 'Quité el permiso de'} escribir de vuelta a la hoja de ${str(input.tracker, 50) ?? 'una tabla'}`,
      'rows',
    ),
  trackers_remove: ({ input }) => {
    const name = str(input.tracker, 50) ?? 'una tabla';
    return plain(input.rowId ? `Borré una fila de ${name}` : `Eliminé la tabla ${name}`, 'rows');
  },
  trackers_define: ({ input }) =>
    plain(`Creé o cambié la tabla ${str(input.name ?? input.slug, 50) ?? ''}`.trim(), 'rows'),
  views_create: ({ input }) => plain(`Creé la vista ${quoted(input.name)}`.trim(), 'view'),
  views_update: ({ input }) =>
    plain(`Cambié la vista ${quoted(input.view ?? input.name)}`.trim(), 'view'),
  views_archive: ({ input }) => plain(`Archivé la vista ${quoted(input.view)}`.trim(), 'view'),
  views_restore: ({ input }) => plain(`Restauré la vista ${quoted(input.view)}`.trim(), 'view'),
  views_share: ({ input }) => plain(`Compartí la vista ${quoted(input.view)}`.trim(), 'view'),
  views_delete: ({ input }) => plain(`Borré la vista ${quoted(input.view)}`.trim(), 'view'),
  apps_notices: ({ input }) =>
    plain(`Ajusté los avisos automáticos de la aplicación ${quoted(input.app)}`.trim(), 'view'),
  apps_restore_version: ({ input }) =>
    plain(
      `Devolví la aplicación ${quoted(input.app)} a la versión ${typeof input.version === 'number' ? input.version : ''}${input.publish ? ' y la publiqué' : ''}`.trim(),
      'view',
    ),
  apps_backup_create: ({ input }) =>
    plain(`Hice una copia de la aplicación ${quoted(input.appName ?? input.app)}`.trim(), 'view'),
  apps_backup_restore_row: ({ input }) =>
    plain(
      `Restauré una fila de ${str(input.table, 50) ?? 'una tabla'} desde una copia de la aplicación ${quoted(input.appName ?? input.app)}`.trim(),
      'rows',
    ),
  apps_backup_restore_table: ({ input, result }) => {
    const n = [result.create, result.update, result.remove].reduce<number>(
      (a, v) => a + (typeof v === 'number' ? v : 0),
      0,
    );
    return plain(
      `Restauré la tabla ${str(input.table, 50) ?? ''} desde una copia de la aplicación ${quoted(input.appName ?? input.app)}${n ? ` (${n} ${n === 1 ? 'fila' : 'filas'})` : ''}`
        .replace(/\s+/g, ' ')
        .trim(),
      'rows',
    );
  },
  apps_backup_restore_config: ({ input }) =>
    plain(
      `Restauré la configuración de la aplicación ${quoted(input.appName ?? input.app)} desde una copia`.trim(),
      'view',
    ),
  apps_backup_restore_code: ({ input }) =>
    plain(
      `Restauré el código de la aplicación ${quoted(input.appName ?? input.app)} desde una copia`.trim(),
      'view',
    ),
  payables_record: ({ input }) =>
    plain(
      `Anoté la factura${input.number ? ` ${str(input.number, 30)}` : ''} de ${str(input.supplierName, 50) ?? 'un proveedor'}`,
      'money',
    ),
  payables_approve: ({ input }) => {
    const n = Array.isArray(input.invoices) ? input.invoices.length : 0;
    return plain(
      `Aprobé ${n === 1 ? 'una factura' : `${n || 'varias'} facturas`} de proveedor`,
      'money',
    );
  },
  payables_schedule: ({ input }) => {
    const n = Array.isArray(input.invoices) ? input.invoices.length : 0;
    return plain(
      `Programé el pago de ${n === 1 ? 'una factura' : `${n || 'varias'} facturas`}`,
      'money',
    );
  },
  accounting_invoice_draft_approve: () =>
    plain('Aprobé algo de la bandeja y lo envié a Siigo', 'money'),
  accounting_invoice_draft_discard: () => plain('Descarté algo de la bandeja de Siigo', 'money'),
  accounting_sources_define: ({ input }) =>
    plain(`Declaré «${str(input.table, 40) ?? 'una tabla'}» como fuente contable`, 'money'),
  accounting_sources_remove: ({ input }) =>
    plain(`Quité «${str(input.table, 40) ?? 'una tabla'}» como fuente contable`, 'money'),
  package_send: ({ input }) =>
    plain(
      `Envié un reporte contable en PDF a ${
        Array.isArray(input.to) && input.to.length
          ? input.to.map((x) => String(x).slice(0, 60)).join(', ')
          : 'quien me indicaron'
      }`,
      'money',
    ),
  reviewer_dismiss: ({ input }) =>
    plain(
      input.action === 'restore'
        ? 'Volví a activar un hallazgo de la revisión contable'
        : 'Marqué un hallazgo de la revisión contable como «no es problema»',
      'money',
    ),
  duplicates_resolve: ({ input }) =>
    plain(
      input.decision === 'same'
        ? 'Uní dos registros que eran el mismo hecho (cuentan una vez)'
        : input.decision === 'different'
          ? 'Separé dos registros que no eran el mismo (cuentan los dos)'
          : 'Reabrí un par de posibles duplicados',
      'money',
    ),
  accounting_outbox_prepare: () => plain('Preparé un borrador para Siigo (por revisar)', 'money'),
  sales_invoice_emit: ({ input }) =>
    plain(`Emití la factura electrónica de ${str(input.document, 40) ?? 'un documento'}`, 'money'),
  sales_quote_create: ({ input }) =>
    plain(`Creé una cotización para ${str(input.client, 50) ?? 'un cliente'}`, 'document'),
  crm_log_activity: ({ input }) =>
    plain(`Anoté ${quoted(input.title)} en el seguimiento comercial`.replace('  ', ' '), 'other'),
  schedule_create: ({ input }) => plain(`Programé la rutina ${quoted(input.name)}`.trim(), 'other'),
  goals_set: ({ input }) =>
    plain(`Fijé la meta ${quoted(input.label ?? input.metricKey)}`.trim(), 'other'),
};

/** `delegated`/rutina -> solo; `confirmed` -> aprobado; el resto, pedido directo. */
export function howOf(
  event: Pick<ActivityEvent, 'decision' | 'surface' | 'mandate_id'>,
): ActivityHow {
  if (event.decision === 'delegated' || event.mandate_id || event.surface === 'schedule')
    return 'auto';
  if (event.decision === 'confirmed') return 'approved';
  return 'direct';
}

/** Lecturas y consultas: no son «lo que hizo» Cortex para esta línea de tiempo. */
const READ_ACTION =
  /^(list|get|search|read|query|status|find|check|view|overview|summary|summarize|preview|plan|brief|report|show|lookup|inspect|explain|recent|syncs|training_status|priorities|due_digests|capture|describe|fetch|count|forecast|compare|analy[sz]e|estimate|validate|dry_run)(_|$)/;

export function isReadTool(toolId: string): boolean {
  if (toolId.startsWith('__') || toolId === 'activity.undo') return false;
  const action = toolId.includes('.') ? toolId.slice(toolId.indexOf('.') + 1) : toolId;
  return READ_ACTION.test(action);
}

/** ¿Esta fila entra en la línea de tiempo? Sólo hechos (ok) y fallos reales. */
/**
 * Los gestos de la pestaña viva no van uno por uno: la visita entera queda en
 * UNA línea (`browser.visit`, escrita al cerrar). Abrirla sí se ve: es lo que
 * la persona aprobó.
 */
const BROWSER_STEPS = new Set([
  'browser.act',
  'browser.read_page',
  'browser.ask_person',
  'browser.request_secret',
  'browser.use_saved_login',
  'browser.close_page',
]);

export function isTimelineEvent(event: ActivityEvent): boolean {
  if (event.tool_id.startsWith('__')) return false;
  if (BROWSER_STEPS.has(event.tool_id)) return false;
  if (event.status !== 'ok' && event.status !== 'error') return false;
  if (event.status === 'error') {
    const reason = event.metadata?.reason;
    // Un input mal formado o un módulo apagado no es algo que Cortex «hizo».
    if (reason === 'validation' || reason === 'module_disabled') return false;
  }
  // Con detalle guardado fue una llamada con efectos, aunque su nombre suene a lectura.
  if (event.metadata?.detail) return true;
  return !isReadTool(event.tool_id);
}

export function describeEvent(event: ActivityEvent): Described {
  const failed = event.status === 'error';
  if (event.tool_id === 'activity.undo') {
    const s = str(event.metadata?.sentence, 120);
    return plain(`Deshice: ${s ?? 'una acción anterior'}`, 'other');
  }
  const { input, result } = detailOf(event);
  const key = event.tool_id.replace(/\./g, '_');
  const built = BUILDERS[key]?.({ input, result, failed });
  const base = built ?? plain(pastFirstPerson(toolLabel(event.tool_id).label), 'other');
  if (!failed) return base;
  // Un fallo no se junta con los aciertos y dice lo que no salió.
  return {
    text: `No pude completar esto: ${base.text.charAt(0).toLowerCase()}${base.text.slice(1)}`,
    group: base.group,
    collapse: null,
  };
}
