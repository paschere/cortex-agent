import { type JobFunction, jobFunctionProfile } from '@cortex/agent-tools/src/briefing/my-day';

/**
 * EL PRIMER DÍA DE QUIEN ENTRA INVITADO.
 *
 * El fundador tiene su puesta en marcha de 15 minutos; quien llega invitado
 * aterrizaba en el producto sin saber para qué le sirve. Esto son tres pasos,
 * hablados según su función, y «hecho» se deriva de los datos, como en
 * `steps.ts`: nada se marca a mano.
 *
 *   1. WhatsApp: Cortex en su teléfono. Vincular un número es decisión de un
 *      administrador (un número vinculado opera con los permisos de la persona),
 *      así que aquí la persona PIDE y espera; el paso cuenta como hecho cuando
 *      el número queda vinculado.
 *   2. Su primer registro: una visita, un caso, un gasto, una entrega… lo que
 *      haga en su trabajo, dicho como lo escribiría.
 *   3. Su día: lo que le llega cada mañana, visto una vez.
 *
 * Pura: el servidor lee los hechos y la pantalla sólo pinta.
 */

export type MemberWhatsapp = 'linked' | 'requested' | 'none';

export interface MemberDayFacts {
  jobFunction: JobFunction | null;
  whatsapp: MemberWhatsapp;
  /** ¿La empresa tiene Cortex en WhatsApp? Sin eso, el paso 1 no aplica. */
  companyWhatsapp: boolean;
  /** Ya dejó al menos una fila en una tabla de la empresa. */
  firstRecord: boolean;
  /** Ya abrió «Mi día» / «Mi semana». */
  sawMyDay: boolean;
}

export type MemberStepId = 'whatsapp' | 'registro' | 'dia';

export interface MemberStep {
  id: MemberStepId;
  title: string;
  text: string;
  status: 'done' | 'waiting' | 'todo';
  /** Lo que escribiría por WhatsApp o en el chat, si aplica. */
  example?: string;
}

export interface MemberDay {
  steps: MemberStep[];
  doneCount: number;
  total: number;
  complete: boolean;
  /** La frase de arriba. */
  headline: string;
}

/** «registrar visita a …» → «registrar visita a Ferretería El Tornillo». */
const EXAMPLE_TAIL: Record<JobFunction, string> = {
  operaciones: 'registrar novedad: se dañó la banda de la línea 2',
  comercial: 'registrar visita a Ferretería El Tornillo, quieren cotización de 40 cajas',
  soporte: 'registrar caso: cliente sin factura de noviembre',
  contable: 'registrar gasto 45.000 almuerzo con cliente',
  campo: 'registrar entrega en Calle 80 #12-30, recibió Marta',
  general: 'registrar pendiente: llamar al proveedor el lunes',
};

export function registerExample(jobFunction: JobFunction | null): string {
  return EXAMPLE_TAIL[jobFunction ?? 'general'];
}

export function buildMemberDay(f: MemberDayFacts): MemberDay {
  const profile = f.jobFunction ? jobFunctionProfile(f.jobFunction) : null;
  const steps: MemberStep[] = [];
  if (f.companyWhatsapp) {
    steps.push({
      id: 'whatsapp',
      title: 'Cortex en tu WhatsApp',
      text:
        f.whatsapp === 'linked'
          ? 'Tu número ya está vinculado. Escríbele a Cortex cuando quieras.'
          : f.whatsapp === 'requested'
            ? 'Ya pediste que vinculen tu número. Te avisamos aquí cuando un administrador lo apruebe.'
            : 'Deja tu número y un administrador lo vincula. Desde ahí registras y consultas sin abrir la web.',
      status: f.whatsapp === 'linked' ? 'done' : f.whatsapp === 'requested' ? 'waiting' : 'todo',
      example: 'mi día',
    });
  }
  steps.push({
    id: 'registro',
    title: 'Tu primer registro',
    text: profile
      ? `Escríbelo como se lo contarías a alguien. Cortex lo pone en la tabla de ${profile.label.toLowerCase()}.`
      : 'Escríbelo como se lo contarías a alguien. Cortex lo pone en la tabla que corresponde.',
    status: f.firstRecord ? 'done' : 'todo',
    example: registerExample(f.jobFunction),
  });
  steps.push({
    id: 'dia',
    title: 'Tu día, cada mañana',
    text: 'Lo atrasado, lo de hoy y lo que espera tu visto bueno. Te llega a las 7:00.',
    status: f.sawMyDay ? 'done' : 'todo',
  });
  // «Esperando al administrador» no cuenta como hecho, pero tampoco bloquea:
  // el recorrido sigue con los otros pasos.
  const doneCount = steps.filter((s) => s.status === 'done').length;
  const complete = doneCount === steps.length;
  return {
    steps,
    doneCount,
    total: steps.length,
    complete,
    headline: complete
      ? 'Listo: Cortex ya trabaja contigo.'
      : doneCount === 0
        ? `${steps.length} pasos cortos para que Cortex te sirva desde hoy.`
        : `Llevas ${doneCount} de ${steps.length}.`,
  };
}
