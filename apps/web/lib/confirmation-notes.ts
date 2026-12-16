import { riskOfTool } from '@/lib/risk';

/**
 * Why each gated tool is gated — shared by the MCP confirmation flow and the
 * web chat's ConfirmationPrompt so both surfaces explain stakes the same way.
 * Pure data: safe to import from client components.
 *
 * Written in Spanish because these are read by the person deciding whether to
 * approve an action, not by the model. Each one answers the only question that
 * matters at that moment: what happens if I say yes, and can I take it back?
 */
export const CONFIRMATION_NOTES: Record<string, string> = {
  'gmail.send_draft':
    'Envía un correo real desde tu Gmail a sus destinatarios. Una vez enviado no se puede recuperar, y te representa a ti y a la empresa ante quien lo reciba.',
  'gmail.send_message':
    'Envía este mensaje, tal cual está escrito acá, desde tu Gmail. Lo que apruebas es exactamente lo que sale — no hay borrador de por medio que alguien pueda cambiar después. Una vez enviado no se puede recuperar.',
  'gmail.draft': 'Crea un borrador en tu Gmail. No se envía nada, pero aparece en tu bandeja.',
  'gcal.create_event':
    'Crea un evento y manda la invitación por correo a todos los asistentes — la gente de fuera la ve de inmediato.',
  'slack.post_message': 'Publica un mensaje en Slack que todos en el canal ven apenas cae.',
  'whatsapp.reply':
    'Le escribe al cliente por WhatsApp, desde el número de la empresa, dentro de la conversación que él abrió. Sale tal cual está escrito y no se puede borrar de su teléfono. Desde ese momento la conversación la atiende una persona, no el bot.',
  'whatsapp.group_send':
    'Escribe en un grupo de WhatsApp desde el número de la empresa, solo en un grupo que un administrador habilitó. Lo ve todo el grupo (también quien no trabaja aquí) y no se puede borrar de sus teléfonos. El número no usa la API oficial: demasiados mensajes automáticos pueden hacer que WhatsApp lo bloquee.',
  'gdrive.upload_file':
    'Copia el archivo a una carpeta de tu Google Drive que ya existe y, si se piden, crea dentro las subcarpetas que falten. Usa tu permiso de escritura en Drive; si lo repites no se duplica.',
  // Trámites web (migration 0087). The note has to say the two things that
  // make this different from every other write on the list: it happens on a
  // system nobody here administers, and with the company's own login.
  // La nómina propia y el SG-SST (0194). Los salarios no salen de la empresa.
  'payroll.register_novelty':
    'Agrega una novedad a la nómina de esa persona (horas extra, incapacidad, licencia, bono…). Cambia lo que se le liquida en el periodo; se puede anular en Nómina mientras el periodo no esté aprobado.',
  'payroll.approve_period':
    'Aprueba la nómina liquidada: el neto y la PILA entran a la caja proyectada y queda el aviso del día de pago. No paga nada; después de aprobada ya no se vuelve a liquidar.',
  'payroll.leave_decide':
    'Le responde a la persona su solicitud de ausencia. Si la apruebas, entra a la nómina del periodo y descuenta del saldo de vacaciones.',
  'sst.log_activity':
    'Deja la actividad en el registro del SG-SST (y su aviso si es futura). Es evidencia ante una visita de MinTrabajo o la ARL.',
  'sst.report_incident':
    'Registra el accidente o incidente y crea los avisos de FURAT (2 días hábiles) e investigación (15 días). No le reporta nada a la ARL: eso se hace en su portal.',
  'browser.submit_flow':
    'Entra al portal con la credencial de la empresa y radica o envía lo que diga el trámite. Pasa en el sistema de un tercero: desde acá no se puede deshacer ni cancelar.',
  'hubspot.create_contact':
    'Crea un registro permanente en el CRM que todo el equipo comercial va a ver y usar.',
  'hubspot.create_deal':
    'Crea un negocio en el embudo — va a aparecer en los pronósticos y en los reportes.',
  'hubspot.update_deal':
    'Modifica datos vivos del negocio (etapa, monto, campos) de los que dependen el equipo y los pronósticos. Los valores anteriores se pierden.',
  'hubspot.log_activity':
    'Escribe una nota de actividad en la línea de tiempo del CRM, visible para todo el equipo.',
  'github.create_issue':
    'Crea un issue visible para todo el equipo en el repositorio y notifica a quienes lo siguen.',
  'github.create_issue_comment':
    'Publica un comentario visible para todos los que siguen el issue.',
  'linear.create_issue': 'Crea un issue que el equipo de ingeniería va a revisar y atender.',
  'linear.create_comment': 'Publica un comentario visible para todos en el issue.',
  'gsheets.append_row':
    'Agrega una fila a una hoja compartida que otros pueden estar usando para reportes.',
  'schedule.create':
    'Crea una rutina DESATENDIDA que se ejecuta sola según su programación, sin que nadie la supervise. Sigue corriendo hasta que la pauses.',
  'views.schedule_pulse':
    'Crea una rutina DESATENDIDA que cada mañana reescribe el «Resumen de hoy» de la vista con sus propias cifras y te lo deja en la conversación de la rutina. Sólo escribe en esa vista; se pausa o se borra en /schedules.',
  'views.schedule_weekly_review':
    'Crea una rutina DESATENDIDA que cada semana escribe la «Revisión semanal» (qué mejoró, qué empeoró, lo que hizo Cortex y tres acciones) y te la deja en la conversación de la rutina. Sólo escribe en el bloque «Semana» del pulso; se pausa o se borra en /schedules.',
  'pipeline.create':
    'Guarda un procedimiento reutilizable que cualquiera del equipo puede ejecutar desde cualquier lado — un error en su diseño se repite en cada ejecución.',
  'pipeline.update':
    'Cambia un procedimiento compartido para todos los que lo usan, desde la próxima ejecución.',
  // Lo que cambia DENTRO de Cortex: tablas, vistas y aplicaciones propias. Nada
  // de esto sale a un tercero; lo que se dice es qué cambia y si se recoge.
  'trackers.define':
    'Crea la tabla, o cambia sus campos si ya existe, dentro de Cortex. No sale nada a un tercero. Las filas que ya hay se conservan; los campos que no estén en la lista dejan de verse. No tiene botón Deshacer, pero se puede volver a cambiar.',
  'trackers.set_flow':
    'Cambia las reglas de estados de una tabla de Cortex: quién puede pasar un registro de un estado a otro y qué se exige. Rige desde ya para todos los que la usan. Las filas no se tocan y se puede volver a cambiar.',
  'apps.apply_draft':
    'Crea dentro de Cortex la aplicación del borrador completa: sus tablas nuevas, sus roles y sus pantallas, de una vez. Queda sin publicar, así que nadie más la ve todavía; si un paso falla, se deshace todo.',
  'apps.update':
    'Cambia el borrador de una aplicación de Cortex (pantallas, roles, permisos). Quienes la usan siguen viendo la última versión publicada hasta que se publique, y se puede volver a una versión anterior.',
  'views.create':
    'Crea una vista nueva dentro de Cortex. No cambia datos ni envía nada; se puede archivar cuando quieras.',
  'views.update':
    'Cambia el contenido de una vista que ya existe dentro de Cortex, para todos los que la ven. No toca los datos de las tablas.',
  'presentations.create_pdf':
    'Genera un documento de presentación de un candidato para cliente, con su nombre y su perfil adentro, que puede terminar compartido por fuera.',
};

const FAMILY_SYSTEM: Record<string, string> = {
  gmail: 'tu cuenta de Gmail',
  gcal: 'tu Google Calendar',
  gsheets: 'una hoja de cálculo compartida',
  hubspot: 'el CRM de HubSpot',
  github: 'GitHub',
  linear: 'Linear',
  slack: 'Slack',
  schedule: 'el programador de rutinas desatendidas',
  pipeline: 'la biblioteca de procedimientos compartida',
  presentations: 'la biblioteca de presentaciones para cliente',
  payroll: 'la nómina de la empresa',
  sst: 'el registro del SG-SST de la empresa',
  kb: 'el cerebro, la memoria compartida',
  vehicles: 'el registro de vehículos y, a través de él, el RUNT y el SIMIT',
  browser: 'un portal de un tercero, con la credencial de la empresa',
  // Custom tools (migración 0067) llevan el id `custom.<slug>`. No podemos
  // nombrar el sistema — cada empresa apunta la suya a donde necesita — así que
  // lo que se dice es lo único que sí sabemos y que sí importa a la hora de
  // aprobar: es un sistema de la propia empresa y el cambio queda hecho allá.
  custom: 'un sistema propio de tu empresa conectado por un administrador',
};

/**
 * Lo que vive DENTRO de Cortex: cambiarlo no toca a ningún tercero, así que la
 * frase del riesgo no puede decir «sistema externo». Qué se cambia, en palabras.
 */
const FAMILY_INTERNAL: Record<string, string> = {
  trackers: 'las tablas de tu espacio',
  views: 'las vistas de tu espacio',
  apps: 'las aplicaciones de tu espacio',
  memory: 'lo que Cortex recuerda de tu empresa',
  tasks: 'las tareas',
  goals: 'las metas de tu espacio',
};

export function confirmationReason(toolId: string): string {
  const note = CONFIRMATION_NOTES[toolId];
  if (note) return note;
  const family = toolId.split('.')[0] ?? '';
  const internal = FAMILY_INTERNAL[family];
  if (internal) {
    if (riskOfTool(toolId).level === 'alto')
      return `Quita o borra algo de ${internal}, dentro de Cortex. No sale nada a un tercero, pero no se recupera desde aquí.`;
    return `Cambia ${internal}, dentro de Cortex. No sale nada a un tercero; revisa el detalle antes de aprobar.`;
  }
  const system = FAMILY_SYSTEM[family] ?? 'un sistema externo';
  return `Ejecuta una escritura sobre ${system} — cambia datos reales fuera de esta conversación y puede quedar visible para otras personas.`;
}

/**
 * Lo que la persona «dice» al aprobar, para que el bot pueda SEGUIR.
 *
 * El historial entre turnos es texto (app/api/chat/route.ts lo relee de
 * `messages` como role+content, a propósito), así que el resultado de una
 * herramienta confirmada no le llega al modelo por ningún canal estructurado.
 * Regenerar el turno tras confirmar era un bucle: el modelo no veía el
 * resultado, volvía a llamar la herramienta, y la herramienta volvía a pedir
 * confirmación — se vio en producción con la pestaña viva del navegador,
 * aprobación tras aprobación de la misma pestaña.
 *
 * La salida es el mismo canal de ChoicePrompt: la aprobación entra como
 * MENSAJE DE LA PERSONA con el desenlace en palabras, y las palabras llevan
 * lo que el siguiente turno necesita para actuar (el id de la pestaña, la
 * URL). Es honesto además: la aprobación ES de la persona, y el transcript
 * la muestra donde ocurrió.
 */
export function confirmationFollowUp(toolId: string, result: unknown): string {
  const r = (result && typeof result === 'object' ? result : {}) as Record<string, unknown>;
  if (toolId === 'browser.open_page' || toolId === 'browser.open_chrome_page') {
    const sessionId = typeof r.sessionId === 'string' ? r.sessionId : '';
    const page = (r.page && typeof r.page === 'object' ? r.page : {}) as Record<string, unknown>;
    const url = typeof page.url === 'string' ? page.url : '';
    // Solo el dominio: una URL real puede ser un /sorry/index de Google con
    // 400 caracteres de querystring, y esto es un mensaje que una persona lee
    // en el cuerpo del chat. El bot no la necesita — con el id de pestaña le
    // basta, y la página como está se la da browser.read_page.
    const host = (() => {
      try {
        return url ? new URL(url).host : '';
      } catch {
        return '';
      }
    })();
    if (sessionId) {
      // El id viaja en el texto porque es lo único que browser.act necesita
      // para retomar EXACTAMENTE esta pestaña en vez de abrir otra.
      if (toolId === 'browser.open_chrome_page') {
        return `Aprobé y la pestaña ya quedó abierta en mi Chrome${host ? ` en ${host}` : ''} (id de pestaña: ${sessionId}). No la vuelvas a abrir: continúa ahí con lo que ibas a hacer.`;
      }
      return `Aprobé y la pestaña ya quedó abierta${host ? ` en ${host}` : ''} (id de pestaña: ${sessionId}). La estoy viendo en vivo aquí en el chat. No la vuelvas a abrir: continúa ahí con lo que ibas a hacer.`;
    }
  }
  return 'Aprobé y ya se ejecutó. Sigue con el siguiente paso de lo que te pedí, sin repetir lo que ya quedó hecho.';
}

/**
 * ¿Este mensaje de la persona es una SEÑAL DE CONTROL fabricada por nuestras
 * propias tarjetas, y no una pregunta?
 *
 * Las tarjetas de la pestaña viva escriben por la persona («Aprobé y la
 * pestaña ya quedó abierta…», «Ya terminé en la página…», «Ya escribí “la
 * clave”…») y esas frases superan las 8 palabras con las que la compuerta de
 * RAG decide buscar en Brain Knowledge. Resultado visto en producción: cada
 * aviso de control disparaba una búsqueda, la búsqueda no encontraba nada, y
 * el modelo le narraba a la persona que su aviso «no aparece en la memoria de
 * la empresa» — ruido puro. Un aviso de control no es una pregunta: no se
 * busca nada con él.
 *
 * Por prefijo y no por marca invisible: estas frases las escribimos nosotros
 * (aquí mismo y en BrowserLive.tsx), así que el prefijo es estable por
 * construcción. Si alguna cambia allá, cámbiala aquí.
 */
const CONTROL_MESSAGE_STEMS = [
  'Aprobé y ',
  'Aprobé el plan',
  'Ya terminé en la página',
  'Ya escribí «',
  'Edité la app en el panel',
] as const;

export function isControlHandoffMessage(message: string): boolean {
  const trimmed = message.trim();
  return CONTROL_MESSAGE_STEMS.some((stem) => trimmed.startsWith(stem));
}
