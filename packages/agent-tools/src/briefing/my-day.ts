import { plural } from '../commitments/shape';
import { formatCompactMoney } from '../format/display';

/**
 * «MI DÍA»: LA MAÑANA DE CADA PERSONA SEGÚN A QUÉ SE DEDICA (puro).
 *
 * `buildBriefing` (build.ts) le escribe al dueño lo de la empresa y a los demás
 * «lo suyo», con la misma plantilla. Pero un vendedor y una auxiliar contable
 * no tienen la misma mañana: al vendedor le importan primero los seguimientos
 * con clientes; al de soporte, los casos que se están pasando de tiempo; a la
 * de campo, las visitas de hoy. Aquí vive UN motor y seis perfiles escritos
 * como texto —orden de las secciones, cómo se llama «una tarea» en ese oficio y
 * qué atajos de WhatsApp le sirven—, no código por cliente.
 *
 * Reglas:
 *   · Cada sección produce a lo sumo UNA frase, con cifras ya leídas.
 *   · Máximo 5 frases y una línea de atajos. Si no hay nada, `send: false`.
 *   · La plata de la empresa (cartera, contabilidad al día) sólo entra si quien
 *     arma el insumo dice que esta persona la puede ver (`seesCompanyMoney`):
 *     la función NO da permisos; los permisos vienen de su rol.
 *   · Pesos completos; sólo desde mil millones se abrevia (formatCompactMoney).
 */

export const JOB_FUNCTIONS = [
  'operaciones',
  'comercial',
  'soporte',
  'contable',
  'campo',
  'general',
] as const;
export type JobFunction = (typeof JOB_FUNCTIONS)[number];

export function isJobFunction(v: unknown): v is JobFunction {
  return typeof v === 'string' && (JOB_FUNCTIONS as readonly string[]).includes(v);
}

export type MyDaySection =
  | 'approvals'
  | 'flow'
  | 'overdue_work'
  | 'today_work'
  | 'followups'
  | 'internal'
  | 'receivables'
  | 'catchup';

export interface JobFunctionProfile {
  id: JobFunction;
  /** Cómo se ve en la lista del administrador. */
  label: string;
  /** Una línea para que el administrador sepa a quién ponerle esta función. */
  who: string;
  /** El orden en que se cuentan las cosas: lo primero es lo que más le importa. */
  order: MyDaySection[];
  /** Cómo se llama una unidad de trabajo en este oficio. */
  work: { one: string; many: string; lateOne: string; lateMany: string; oldest: string };
  /** Atajos para WhatsApp: lo que escribiría con una mano. */
  quickCommands: string[];
}

export const JOB_FUNCTION_PROFILES: Record<JobFunction, JobFunctionProfile> = {
  operaciones: {
    id: 'operaciones',
    label: 'Operaciones',
    who: 'Planta, bodega, despachos, producción: mueve los registros de un paso al siguiente.',
    order: ['flow', 'overdue_work', 'today_work', 'approvals', 'internal', 'followups'],
    work: {
      one: 'tarea',
      many: 'tareas',
      lateOne: 'tarea atrasada',
      lateMany: 'tareas atrasadas',
      oldest: 'la más vieja',
    },
    quickCommands: ['pendientes', 'registrar novedad …'],
  },
  comercial: {
    id: 'comercial',
    label: 'Comercial',
    who: 'Ventas y cuentas: vive de los seguimientos con clientes.',
    order: ['followups', 'receivables', 'approvals', 'overdue_work', 'today_work', 'flow'],
    work: {
      one: 'tarea',
      many: 'tareas',
      lateOne: 'tarea atrasada',
      lateMany: 'tareas atrasadas',
      oldest: 'la más vieja',
    },
    quickCommands: ['pendientes', 'registrar visita a …', 'registrar cotización …'],
  },
  soporte: {
    id: 'soporte',
    label: 'Soporte',
    who: 'Atención a clientes y casos: le importa que nada se pase de tiempo.',
    order: ['overdue_work', 'today_work', 'flow', 'followups', 'approvals', 'internal'],
    work: {
      one: 'caso',
      many: 'casos',
      lateOne: 'caso atrasado',
      lateMany: 'casos atrasados',
      oldest: 'el más viejo',
    },
    quickCommands: ['pendientes', 'registrar caso …'],
  },
  contable: {
    id: 'contable',
    label: 'Contabilidad',
    who: 'Auxiliar o analista contable: causaciones, conciliaciones, cartera y vencimientos.',
    order: ['catchup', 'receivables', 'approvals', 'overdue_work', 'today_work', 'followups'],
    work: {
      one: 'tarea',
      many: 'tareas',
      lateOne: 'tarea atrasada',
      lateMany: 'tareas atrasadas',
      oldest: 'la más vieja',
    },
    quickCommands: ['pendientes', 'registrar gasto …'],
  },
  campo: {
    id: 'campo',
    label: 'Campo',
    who: 'Técnicos, mensajeros, visitadores: trabajan desde el teléfono, fuera de la oficina.',
    order: ['today_work', 'overdue_work', 'flow', 'approvals', 'followups', 'internal'],
    work: {
      one: 'visita o tarea',
      many: 'visitas y tareas',
      lateOne: 'visita o tarea atrasada',
      lateMany: 'visitas y tareas atrasadas',
      oldest: 'la más vieja',
    },
    quickCommands: ['pendientes', 'registrar entrega …', 'registrar novedad …'],
  },
  general: {
    id: 'general',
    label: 'General',
    who: 'Sin función particular: el resumen de siempre.',
    order: ['approvals', 'overdue_work', 'today_work', 'followups', 'internal', 'flow'],
    work: {
      one: 'tarea',
      many: 'tareas',
      lateOne: 'tarea atrasada',
      lateMany: 'tareas atrasadas',
      oldest: 'la más vieja',
    },
    quickCommands: ['pendientes', 'registrar …'],
  },
};

export function jobFunctionProfile(f: JobFunction | null | undefined): JobFunctionProfile {
  return JOB_FUNCTION_PROFILES[f && isJobFunction(f) ? f : 'general'];
}

export const MY_DAY_MAX_LINES = 5;

export interface MyDayWork {
  title: string;
  /** Fecha límite (AAAA-MM-DD), o null si no tiene. */
  dueOn: string | null;
}

export interface MyDayCommitment {
  title: string;
  dueOn: string;
  /** Con quién es; null = una promesa interna. */
  counterparty: string | null;
}

export interface MyDayFlowStep {
  /** El registro, como lo leería la persona («Pedido 1043»). */
  record: string;
  /** El estado en que está esperando («Por despachar»). */
  state: string;
  /** Hace cuántos días está ahí. */
  sinceDays: number;
}

export interface MyDayInput {
  today: string;
  firstName: string | null;
  jobFunction: JobFunction | null;
  /** Lo abierto que tiene asignado. */
  work: MyDayWork[];
  /** Sus compromisos vencidos o que vencen en los próximos días. */
  commitments: MyDayCommitment[];
  /** Lo que espera su aprobación (títulos ya legibles). */
  approvals: string[];
  /** Pasos de un flujo que esperan a alguien con su rol. */
  flowSteps?: MyDayFlowStep[];
  /** ¿Puede ver la plata de la empresa? Lo dice su rol, no su función. */
  seesCompanyMoney?: boolean;
  receivables?: {
    overdueAmount: number;
    invoices: number;
    top: { who: string | null; amount: number; daysOverdue: number } | null;
  };
  catchup?: { steps: number; first: string | null };
}

export interface MyDay {
  send: boolean;
  jobFunction: JobFunction;
  title: string;
  lines: string[];
  /** Los atajos sugeridos, ya escritos como frase («Escribe *pendientes* …»). */
  hint: string;
  /** El cuerpo listo para WhatsApp o para un aviso. */
  body: string;
  /** Cuántas secciones tenían algo (aunque no todas quepan). */
  topics: number;
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

function quoteList(titles: string[], max: number): string {
  const shown = titles.slice(0, max).map((t) => `«${clip(t, 50)}»`);
  const more = titles.length - shown.length;
  if (more > 0) return `${shown.join(', ')} y ${more} más`;
  if (shown.length <= 1) return shown.join('');
  return `${shown.slice(0, -1).join(', ')} y ${shown[shown.length - 1]}`;
}

export function buildMyDay(input: MyDayInput): MyDay {
  const profile = jobFunctionProfile(input.jobFunction);
  const today = input.today;
  const w = profile.work;

  const overdueWork = input.work
    .filter((x) => x.dueOn && x.dueOn < today)
    .map((x) => ({ ...x, late: daysBetween(x.dueOn as string, today) }))
    .sort((a, b) => b.late - a.late);
  const todayWork = input.work.filter((x) => x.dueOn === today);
  const soon = input.commitments.filter((c) => daysBetween(today, c.dueOn) <= 2);
  const followups = soon
    .filter((c) => c.counterparty)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const internal = soon
    .filter((c) => !c.counterparty)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const flow = [...(input.flowSteps ?? [])].sort((a, b) => b.sinceDays - a.sinceDays);

  const sentence: Record<MyDaySection, () => string | null> = {
    approvals: () => {
      const n = input.approvals.length;
      if (!n) return null;
      return n === 1
        ? `Te espera 1 aprobación: ${quoteList(input.approvals, 1)}.`
        : `Te esperan ${n} aprobaciones, entre ellas ${quoteList(input.approvals, 2)}.`;
    },
    flow: () => {
      if (!flow.length) return null;
      const first = flow[0] as MyDayFlowStep;
      const stuck =
        first.sinceDays >= 1
          ? `; el más quieto, ${clip(first.record, 50)}, lleva ${plural(first.sinceDays, 'día')} en «${clip(first.state, 40)}»`
          : '';
      return `${flow.length === 1 ? 'Hay 1 registro esperando' : `Hay ${flow.length} registros esperando`} que lo pases al siguiente paso${stuck}.`;
    },
    overdue_work: () => {
      if (!overdueWork.length) return null;
      const worst = overdueWork[0] as (typeof overdueWork)[number];
      return `Tienes ${plural(overdueWork.length, w.lateOne, w.lateMany)}; ${w.oldest} es «${clip(worst.title, 60)}» (${plural(worst.late, 'día')}).`;
    },
    today_work: () => {
      if (!todayWork.length) return null;
      return `Para hoy: ${quoteList(
        todayWork.map((x) => x.title),
        3,
      )}.`;
    },
    followups: () => {
      if (!followups.length) return null;
      const late = followups.filter((c) => c.dueOn < today);
      const first = followups[0] as MyDayCommitment;
      const lead =
        late.length > 0
          ? `Tienes ${plural(late.length, 'seguimiento vencido', 'seguimientos vencidos')} con clientes o proveedores`
          : `Tienes ${plural(followups.length, 'seguimiento', 'seguimientos')} con clientes o proveedores en estos días`;
      return `${lead}; empieza por «${clip(first.title, 60)}» con ${clip(first.counterparty as string, 40).replace(/\.+$/, '')}.`;
    },
    internal: () => {
      if (!internal.length) return null;
      return `Quedaste de entregar ${quoteList(
        internal.map((c) => c.title),
        2,
      )}.`;
    },
    receivables: () => {
      const r = input.receivables;
      if (!input.seesCompanyMoney || !r || r.invoices <= 0) return null;
      const top = r.top
        ? `; la mayor, ${r.top.who ? `${clip(r.top.who, 40)} ` : ''}por ${formatCompactMoney(r.top.amount)} (${plural(r.top.daysOverdue, 'día')} de mora)`
        : '';
      return `La cartera vencida suma ${formatCompactMoney(r.overdueAmount)} en ${plural(r.invoices, 'factura')}${top}.`;
    },
    catchup: () => {
      const c = input.catchup;
      if (!input.seesCompanyMoney || !c || c.steps <= 0) return null;
      return `Para tener los libros al día faltan ${plural(c.steps, 'paso')}${c.first ? `; el primero: ${clip(c.first, 80)}` : ''}.`;
    },
  };

  const lines: string[] = [];
  let topics = 0;
  for (const section of profile.order) {
    const s = sentence[section]();
    if (!s) continue;
    topics += 1;
    if (lines.length < MY_DAY_MAX_LINES) lines.push(s);
  }

  const cmds = profile.quickCommands.map((c) => `*${c}*`);
  const hint = `Escribe ${cmds.length > 1 ? `${cmds.slice(0, -1).join(', ')} o ${cmds[cmds.length - 1]}` : cmds[0]}.`;
  const hello = input.firstName ? `, ${input.firstName}` : '';
  const title = lines.length
    ? `Tu día${hello}: ${plural(topics, 'cosa', 'cosas')} para mirar`
    : `Tu día${hello}: nada pendiente`;
  const body = lines.length
    ? `${lines.map((l) => `• ${l}`).join('\n')}\n\n${hint}`
    : `No tienes nada atrasado ni pendiente de aprobar. ${hint}`;

  return {
    send: lines.length > 0,
    jobFunction: profile.id,
    title: clip(title, 160),
    lines,
    hint,
    body: clip(body, 1_200),
    topics,
  };
}
