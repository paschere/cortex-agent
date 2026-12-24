import { z } from 'zod';
import type { JobFunction } from '../briefing/my-day';
import { registerTool } from '../index';
import type { FlowDef } from './flow';

/**
 * PLANTILLAS DE FLUJO: LOS PROCESOS DE TODA EMPRESA, LISTOS PARA ARMAR (puro).
 *
 * Toda empresa tiene los mismos seis o siete procesos de personas: pedir una
 * compra, pedir vacaciones, una visita de campo, un caso de soporte, un
 * reembolso, una cotización que se vuelve venta, una novedad en la operación.
 * Hasta aquí cada uno se armaba describiéndolo desde cero. Este catálogo los
 * deja escritos como DATOS —campos, estados, saltos y requisitos— que salen
 * por el mismo `trackers.define` de siempre (con su tarjeta de aprobación):
 * no hay un motor nuevo, hay buenas plantillas para el motor de flujos
 * (flow.ts), que el servidor ya hace cumplir en todas partes.
 *
 * Pensadas para quien ejecuta, no para quien mira: pocos campos, un paso por
 * toque, la foto o la firma justo donde se necesitan, y cada estado dice en
 * palabras de oficio dónde está la cosa.
 *
 * Los roles (`approverRole`) sólo tienen sentido dentro de una app con roles;
 * sin él, los saltos quedan abiertos a quien pueda editar la fila.
 */

export interface WorkflowTemplateField {
  key: string;
  label: string;
  type: 'text' | 'longtext' | 'number' | 'date' | 'money' | 'select' | 'file' | 'location';
  required?: boolean;
  options?: string[];
  default?: string;
  accept?: 'image' | 'any' | 'signature';
  help?: string;
  min?: number | string;
  max?: number | string;
}

export interface WorkflowTemplate {
  id: string;
  name: string;
  /** Una línea para ofrecerla. */
  description: string;
  /** Para quién es sobre todo (sirve para sugerirla según la función). */
  forWhom: JobFunction[];
  slug: string;
  /** La llave del campo de estado. */
  stateField: string;
  states: string[];
  /** Estados fuera de la línea principal (rechazada, perdida…): sólo se llega por `extraSteps`. */
  sideStates?: string[];
  /** Saltos además de la línea principal: a un estado lateral, o de vuelta atrás. */
  extraSteps?: Array<{ from: string[]; to: string }>;
  /** Saltos que sólo hace quien aprueba (si se da `approverRole`). */
  approvalSteps?: string[];
  requirements?: Record<
    string,
    Array<{ kind: 'field' | 'photo' | 'signature' | 'comment'; field: string }>
  >;
  fields: WorkflowTemplateField[];
  /** El campo de plata que puede subir la aprobación a otro rol («más de X, el gerente»). */
  amountField?: string;
  /** Cómo se pide desde WhatsApp. */
  whatsappExample: string;
}

const estado = (options: string[]): WorkflowTemplateField => ({
  key: 'estado',
  label: 'Estado',
  type: 'select',
  required: true,
  options,
  default: options[0] as string,
});

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: 'solicitud_compra',
    name: 'Solicitud de compra',
    description:
      'Alguien pide comprar algo, el jefe aprueba, compras compra y quien pidió confirma que llegó.',
    forWhom: ['operaciones', 'campo', 'general'],
    slug: 'solicitudes_compra',
    stateField: 'estado',
    states: ['Solicitada', 'Aprobada', 'Comprada', 'Recibida', 'Rechazada'],
    sideStates: ['Rechazada'],
    extraSteps: [{ from: ['Solicitada'], to: 'Rechazada' }],
    approvalSteps: ['Aprobada', 'Rechazada'],
    requirements: {
      Rechazada: [{ kind: 'comment', field: 'motivo' }],
      Recibida: [{ kind: 'photo', field: 'foto_recibido' }],
    },
    fields: [
      { key: 'que', label: 'Qué se necesita', type: 'text', required: true },
      { key: 'cantidad', label: 'Cantidad', type: 'number', min: 0 },
      { key: 'valor', label: 'Valor estimado', type: 'money', min: 0 },
      { key: 'para_cuando', label: 'Para cuándo', type: 'date', min: 'today' },
      { key: 'solicitante', label: 'Quién pide', type: 'text', default: 'viewer' },
      { key: 'motivo', label: 'Motivo del rechazo', type: 'text' },
      { key: 'foto_recibido', label: 'Foto de lo recibido', type: 'file', accept: 'image' },
    ],
    amountField: 'valor',
    whatsappExample: 'registrar solicitud de compra: 3 cajas de guantes para bodega',
  },
  {
    id: 'permiso_vacaciones',
    name: 'Permisos y vacaciones',
    description: 'La persona pide días, su jefe aprueba o rechaza con motivo, y queda el registro.',
    forWhom: ['operaciones', 'comercial', 'soporte', 'contable', 'campo', 'general'],
    slug: 'permisos',
    stateField: 'estado',
    states: ['Solicitado', 'Aprobado', 'Disfrutado', 'Rechazado'],
    sideStates: ['Rechazado'],
    extraSteps: [{ from: ['Solicitado'], to: 'Rechazado' }],
    approvalSteps: ['Aprobado', 'Rechazado'],
    requirements: { Rechazado: [{ kind: 'comment', field: 'motivo' }] },
    fields: [
      { key: 'persona', label: 'Persona', type: 'text', required: true, default: 'viewer' },
      {
        key: 'tipo',
        label: 'Tipo',
        type: 'select',
        required: true,
        options: ['Vacaciones', 'Permiso', 'Cita médica', 'Calamidad', 'Otro'],
      },
      { key: 'desde', label: 'Desde', type: 'date', required: true },
      { key: 'hasta', label: 'Hasta', type: 'date', required: true },
      { key: 'motivo', label: 'Motivo del rechazo', type: 'text' },
    ],
    whatsappExample: 'registrar permiso: cita médica el viernes en la mañana',
  },
  {
    id: 'visita_campo',
    name: 'Visita de campo',
    description:
      'Se programa una visita; el técnico marca que va, que llegó (con ubicación) y la cierra con foto y firma del cliente.',
    forWhom: ['campo', 'operaciones', 'comercial'],
    slug: 'visitas',
    stateField: 'estado',
    states: ['Programada', 'En camino', 'En sitio', 'Terminada', 'Revisada'],
    approvalSteps: ['Revisada'],
    requirements: {
      'En sitio': [{ kind: 'field', field: 'ubicacion' }],
      Terminada: [
        { kind: 'photo', field: 'foto' },
        { kind: 'signature', field: 'firma_cliente' },
      ],
    },
    fields: [
      { key: 'cliente', label: 'Cliente', type: 'text', required: true },
      { key: 'direccion', label: 'Dirección', type: 'text' },
      { key: 'fecha', label: 'Fecha', type: 'date', required: true, default: 'today' },
      { key: 'tecnico', label: 'Técnico', type: 'text', default: 'viewer' },
      { key: 'ubicacion', label: 'Ubicación al llegar', type: 'location' },
      { key: 'que_se_hizo', label: 'Qué se hizo', type: 'longtext' },
      { key: 'foto', label: 'Foto del trabajo', type: 'file', accept: 'image' },
      { key: 'firma_cliente', label: 'Firma del cliente', type: 'file', accept: 'signature' },
    ],
    whatsappExample: 'registrar visita a Ferretería El Sol mañana a las 9',
  },
  {
    id: 'caso_soporte',
    name: 'Caso de soporte',
    description:
      'Entra un caso, alguien lo toma, puede quedar esperando al cliente, se resuelve con una nota y se cierra.',
    forWhom: ['soporte', 'comercial'],
    slug: 'casos',
    stateField: 'estado',
    states: ['Nuevo', 'En atención', 'Esperando cliente', 'Resuelto', 'Cerrado'],
    extraSteps: [{ from: ['Esperando cliente'], to: 'En atención' }],
    requirements: { Resuelto: [{ kind: 'comment', field: 'solucion' }] },
    fields: [
      { key: 'cliente', label: 'Cliente', type: 'text', required: true },
      { key: 'asunto', label: 'Asunto', type: 'text', required: true },
      {
        key: 'prioridad',
        label: 'Prioridad',
        type: 'select',
        options: ['Alta', 'Media', 'Baja'],
        default: 'Media',
      },
      { key: 'responsable', label: 'Responsable', type: 'text', default: 'viewer' },
      { key: 'detalle', label: 'Detalle', type: 'longtext' },
      { key: 'solucion', label: 'Cómo se resolvió', type: 'longtext' },
    ],
    whatsappExample: 'registrar caso: Acme no recibió la factura de noviembre',
  },
  {
    id: 'reembolso_gastos',
    name: 'Reembolso de gastos',
    description:
      'La persona sube el gasto con la foto del soporte, el jefe aprueba y contabilidad marca que pagó.',
    forWhom: ['campo', 'comercial', 'contable', 'general'],
    slug: 'reembolsos',
    stateField: 'estado',
    states: ['Registrado', 'Aprobado', 'Pagado', 'Rechazado'],
    sideStates: ['Rechazado'],
    extraSteps: [{ from: ['Registrado'], to: 'Rechazado' }],
    approvalSteps: ['Aprobado', 'Rechazado'],
    requirements: {
      Registrado: [{ kind: 'photo', field: 'soporte' }],
      Rechazado: [{ kind: 'comment', field: 'motivo' }],
    },
    fields: [
      { key: 'concepto', label: 'Concepto', type: 'text', required: true },
      { key: 'valor', label: 'Valor', type: 'money', required: true, min: 0 },
      {
        key: 'fecha',
        label: 'Fecha del gasto',
        type: 'date',
        required: true,
        default: 'today',
        max: 'today',
      },
      { key: 'persona', label: 'Quién lo pagó', type: 'text', default: 'viewer' },
      { key: 'soporte', label: 'Foto de la factura o recibo', type: 'file', accept: 'image' },
      { key: 'motivo', label: 'Motivo del rechazo', type: 'text' },
    ],
    amountField: 'valor',
    whatsappExample: 'registrar gasto 45.000 almuerzo con cliente',
  },
  {
    id: 'cotizacion_venta',
    name: 'Cotización a venta',
    description:
      'Cada cotización va de enviada a negociación y termina ganada (con el valor final) o perdida (con el motivo).',
    forWhom: ['comercial'],
    slug: 'cotizaciones',
    stateField: 'estado',
    states: ['Por enviar', 'Enviada', 'En negociación', 'Ganada', 'Perdida'],
    sideStates: ['Perdida'],
    extraSteps: [{ from: ['Enviada', 'En negociación'], to: 'Perdida' }],
    requirements: {
      Ganada: [{ kind: 'field', field: 'valor_final' }],
      Perdida: [{ kind: 'comment', field: 'motivo_perdida' }],
    },
    fields: [
      { key: 'cliente', label: 'Cliente', type: 'text', required: true },
      { key: 'valor', label: 'Valor cotizado', type: 'money', min: 0 },
      { key: 'vendedor', label: 'Vendedor', type: 'text', default: 'viewer' },
      { key: 'seguimiento', label: 'Próximo seguimiento', type: 'date' },
      { key: 'valor_final', label: 'Valor final', type: 'money', min: 0 },
      { key: 'motivo_perdida', label: 'Por qué se perdió', type: 'text' },
    ],
    whatsappExample: 'registrar cotización a Acme por 12.400.000, seguimiento el lunes',
  },
  {
    id: 'novedad_operacion',
    name: 'Novedad en la operación',
    description:
      'Quien ve el problema lo reporta con foto en un toque; el supervisor lo revisa y lo cierra contando qué se hizo.',
    forWhom: ['operaciones', 'campo'],
    slug: 'novedades',
    stateField: 'estado',
    states: ['Reportada', 'En revisión', 'Resuelta'],
    approvalSteps: ['Resuelta'],
    requirements: {
      Reportada: [{ kind: 'photo', field: 'foto' }],
      Resuelta: [{ kind: 'comment', field: 'que_se_hizo' }],
    },
    fields: [
      { key: 'que_paso', label: 'Qué pasó', type: 'text', required: true },
      { key: 'donde', label: 'Dónde', type: 'text' },
      {
        key: 'gravedad',
        label: 'Gravedad',
        type: 'select',
        options: ['Para ya', 'Hoy', 'Puede esperar'],
        default: 'Hoy',
      },
      { key: 'foto', label: 'Foto', type: 'file', accept: 'image' },
      { key: 'reporta', label: 'Quién reporta', type: 'text', default: 'viewer' },
      { key: 'que_se_hizo', label: 'Qué se hizo', type: 'longtext' },
    ],
    whatsappExample: 'registrar novedad: se dañó la banda 2 de empaque',
  },
];

export function workflowTemplateById(id: string): WorkflowTemplate | undefined {
  return WORKFLOW_TEMPLATES.find((t) => t.id === id);
}

/** Las que le sirven a una función, primero las hechas para ella. */
export function workflowTemplatesFor(f: JobFunction | null): WorkflowTemplate[] {
  if (!f || f === 'general') return [...WORKFLOW_TEMPLATES];
  return [...WORKFLOW_TEMPLATES].sort(
    (a, b) => Number(b.forWhom.includes(f)) - Number(a.forWhom.includes(f)),
  );
}

/**
 * El flujo de una plantilla: los estados principales en línea, más las
 * salidas laterales. Con `approverRole`, los pasos de aprobación quedan sólo
 * para ese rol de la app.
 */
export interface WorkflowOptions {
  /** Rol de la app que aprueba (los pasos de `approvalSteps`). */
  approverRole?: string;
  /** Por encima de `aboveAmount` en `amountField`, aprueba este otro rol. */
  seniorRole?: string;
  aboveAmount?: number;
}

export function workflowFlow(t: WorkflowTemplate, opts: WorkflowOptions = {}): FlowDef {
  const side = new Set(t.sideStates ?? []);
  const main = t.states.filter((s) => !side.has(s));
  const approval = new Set(t.approvalSteps ?? []);
  const senior =
    t.amountField && opts.seniorRole && opts.aboveAmount !== undefined && opts.aboveAmount >= 0
      ? { field: t.amountField, amount: opts.aboveAmount, roles: [opts.seniorRole] }
      : null;
  const roles = (to: string) =>
    approval.has(to) && (opts.approverRole || senior)
      ? {
          ...(opts.approverRole ? { roles: [opts.approverRole] } : {}),
          ...(senior ? { above: senior } : {}),
        }
      : {};
  const transitions: NonNullable<FlowDef['transitions']> = [];
  for (let i = 0; i + 1 < main.length; i++) {
    const to = main[i + 1] as string;
    transitions.push({ from: main[i] as string, to, ...roles(to) });
  }
  for (const exit of t.extraSteps ?? [])
    for (const from of exit.from)
      if (!transitions.some((x) => x.from === from && x.to === exit.to))
        transitions.push({ from, to: exit.to, ...roles(exit.to) });
  return {
    states: t.states,
    transitions,
    ...(t.requirements ? { requirements: t.requirements } : {}),
  };
}

/** Lo que se le pasa a `trackers.define` para armarla (con su tarjeta de aprobación). */
export function workflowDefineInput(
  t: WorkflowTemplate,
  opts: WorkflowOptions & { slug?: string; name?: string } = {},
): { slug: string; name: string; fields: Array<WorkflowTemplateField & { flow?: FlowDef }> } {
  return {
    slug: opts.slug ?? t.slug,
    name: opts.name ?? t.name,
    fields: [
      ...t.fields.slice(0, 1),
      { ...estado(t.states), flow: workflowFlow(t, opts) },
      ...t.fields.slice(1),
    ],
  };
}

export const trackersWorkflowTemplates = registerTool({
  id: 'trackers.workflow_templates',
  description:
    'List READY-MADE WORKFLOW TEMPLATES for everyday people processes — solicitud de compra, permisos y vacaciones, visita de campo (with GPS, photo and customer signature), caso de soporte, reembolso de gastos (with receipt photo), cotización a venta, novedad en la operación — each with its fields, states, side states (rechazada/perdida) and what must be filled to enter a state. Use it when someone wants to "organize", "control" or "llevar" one of these, or asks what processes Cortex can set up. Read-only: it returns, per template, the exact `define` input; to create it call trackers.define with that input (it asks for confirmation). Pass approverRole (an app role key such as "supervisor") only when the table lives in an app with roles, so approval steps are reserved to that role; add seniorRole + aboveAmount for «more than $ X is approved by the manager» (purchase requests and expense refunds). Pass jobFunction to sort the ones for that kind of worker first.',
  inputSchema: z.object({
    id: z.string().max(40).optional().describe('One template only.'),
    jobFunction: z
      .enum(['operaciones', 'comercial', 'soporte', 'contable', 'campo', 'general'])
      .optional(),
    approverRole: z
      .string()
      .regex(/^[a-z][a-z0-9_]{1,31}$/)
      .optional(),
    seniorRole: z
      .string()
      .regex(/^[a-z][a-z0-9_]{1,31}$/)
      .optional()
      .describe(
        'App role that approves when the amount is above aboveAmount (compras, reembolsos).',
      ),
    aboveAmount: z.number().finite().nonnegative().optional(),
  }),
  outputSchema: z.object({
    templates: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        description: z.string(),
        states: z.array(z.string()),
        whatsappExample: z.string(),
        define: z.unknown(),
      }),
    ),
    markdown: z.string(),
  }),
  handler: async (input) => {
    const list = input.id
      ? WORKFLOW_TEMPLATES.filter((t) => t.id === input.id)
      : workflowTemplatesFor(input.jobFunction ?? null);
    const opts: WorkflowOptions = {
      ...(input.approverRole ? { approverRole: input.approverRole } : {}),
      ...(input.seniorRole ? { seniorRole: input.seniorRole } : {}),
      ...(input.aboveAmount !== undefined ? { aboveAmount: input.aboveAmount } : {}),
    };
    return {
      templates: list.map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        states: t.states,
        whatsappExample: t.whatsappExample,
        define: workflowDefineInput(t, opts),
      })),
      markdown: list
        .map((t) => `- **${t.name}**: ${t.description} (${t.states.join(' → ')})`)
        .join('\n'),
    };
  },
});
