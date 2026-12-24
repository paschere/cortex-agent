// Registry primitives (registerTool/getTool/listTools/filterTools/runTool) live in
// the leaf module './registry' and are re-exported here FIRST. This ordering is
// load-bearing: every tool file imports `registerTool` from '../index', and the
// tool barrels below (`export * from './hubspot'` etc.) register at module load.
// Re-exporting the registry before the barrels guarantees registry.ts is fully
// initialized (its REGISTRY Map constructed) before any registerTool() call runs.
// Inlining the registry here instead caused a TDZ crash at runtime:
// "Cannot access 'REGISTRY' before initialization" — because the hoisted barrel
// re-exports evaluated above the inlined `const REGISTRY`.
export * from './registry';
export * from './types';
// How a thrown anything becomes a sentence. A leaf module (it imports nothing,
// not even from this package), exported early because every surface that runs a
// tool builds its failure envelope with it.
export * from './tool-error';
// The workspace boundary. Exported early and from a leaf module (it imports
// nothing from this package) so anything below can reach it without a cycle.
export * from './tenancy';
// La capa de archivos (app_files, migración 0109). Módulo hoja y puro — no
// registra herramientas — exportado temprano por la misma razón que tenancy.
export * from './files';
export * from './model';
// El experimento Haiku 5.5 contra Sonnet 5.5 en el chat (asignación estable por
// conversación y salida a Sonnet). Puro.
export * from './model-experiment';
// Reparar lo que un modelo devuelve con la forma correcta dentro de la forma
// equivocada. Módulo hoja y puro; va junto a ./model porque es conocimiento
// sobre cómo contesta el proveedor, no sobre ningún dominio del producto.
export * from './structured';
export { writeAuditEvent } from './audit';
export { consumeToken } from './rate-limit';
export {
  createIntegrationsClient,
  pickDefaultAccount,
  pickRequestedAccount,
  resolveAccountForUse,
  withGoogleAccount,
} from './integrations';
export type { IntegrationAccountInfo, IntegrationAccountOpts } from './types';
export * from './gmail';
export * from './gcal';
export * from './google';
// Microsoft 365 through Graph: the same mail and calendar surface as the two
// above, for the customers who run Outlook instead. `./msgraph` is the shared
// client and registers nothing.
export * from './msgraph';
export * from './outlook';
export * from './mscal';
export * from './gsheets';
export * from './hubspot';
export * from './github';
export * from './linear';
// What using Cortex taught it (migration 0083). Placed before ./kb because
// retrieval reads its adjustments, and its own leaf modules import nothing from
// this package.
export * from './learning';
export * from './feedback';
export * from './kb';
// La regla de qué correo merece interrumpir a alguien, y a quién le toca un
// hilo. Viven en `mail/` porque no dependen de quién sirve el buzón.
export {
  type AlertReason,
  type MailAlert,
  type PlanAlertsInput,
  planMailAlerts,
  withinQuietHours,
} from './mail/alerts';
export { type AttentionThread, needsYourAttention } from './mail/attention';
// Arrepentirse de «sólo este chat». Va detrás de ./kb porque entra por la misma
// puerta de ingesta y por la misma frontera de espacios.
export * from './attachments';
export * from './schedule';
export * from './gdrive';
export * from './payroll';
export * from './web';
export * from './flights';
// Next to ./web because it is the same axis -- the open internet -- one step
// further along: ./web reads pages, ./browser fills in their forms. See
// packages/agent-tools/src/browser/index.ts.
export * from './browser';
export * from './format';
export * from './presentations';
export * from './slack';
export * from './people';
export * from './growth';
export * from './vehicles';
// Dated promises Cortex watches on its own — fleet paperwork, contracts,
// customs deadlines, payments. Placed after ./vehicles because the fleet sync
// reads what the RUNT consults left behind, and after ./kb because the
// extraction path goes through the spaces boundary.
export * from './commitments';
// The customer companies everything else hangs off (migration 0075). Placed
// after ./commitments because the client card reads commitment rows and adopts
// the ones whose counterparty already named the client by hand.
export * from './clients';
// Facturas, guías, declaraciones and the rest, read into fields that can be
// summed (migration 0076). Placed after ./clients because a confirmed NIT is
// matched against the client list, and after ./kb because the text it reads and
// the visibility rule it obeys both live there.
export * from './documents';
// Documentos que vencen (migración 0184): SOAT, pólizas, licencias, permisos,
// contratos, leídos con su cita y vigilados como vencimientos. Después de
// ./documents (reusa su puerta de citas) y de ./commitments (vigila con él).
export * from './doc-expirations';
// Lo que de verdad entró, dicho por varias fuentes que no siempre coinciden
// (migración 0098). Va después de ./documents porque la cartera se calcula
// restando pagos a facturas confirmadas, y porque un comprobante de pago es un
// tipo de documento más — el puente lo llama documents/store al confirmar.
export * from './payments';
// Metas: el número contra el que se compara todo lo demás (migración 0101). Va
// DESPUÉS de ./commitments, ./documents, ./payments, ./vehicles y ./actions
// porque su catálogo de métricas mide exactamente esas cinco cosas y sólo
// ofrece las que este espacio de trabajo puede calcular hoy — llega a ellas por
// import directo del módulo hoja, así que la posición de esta línea no decide
// nada, pero leerla en orden sí cuenta la historia.
export * from './goals';
// La ficha de la empresa (migración 0104): hechos estructurados que van ENTEROS
// en el prompt de cada turno de cada superficie, nunca recuperados por parecido.
// No depende de ningún otro módulo —su shape no importa nada— así que la
// posición de esta línea no decide nada; va junto a ./goals porque son los dos
// sitios donde una persona declara algo que después juzga o gobierna a Cortex.
export * from './company';
// La línea de mando (migración 0106): quién le responde a quién. Va después de
// ./company porque contesta la otra mitad de la misma pregunta y las dos
// cabeceras conviene leerlas juntas — «Quién es quién» dice quién DECIDE qué y
// lo escribe una persona a mano; esto dice quién RESPONDE ante quién y sólo
// cubre a los que tienen cuenta. Ninguna de las dos es el organigrama, y la
// diferencia está argumentada en directory/tools.ts.
//
// No importa nada de ./commitments a propósito, aunque su primer consumidor sea
// el vigilante de compromisos: la línea de mando es del directorio, no de los
// vencimientos, y la dependencia va en el sentido correcto — quien resuelve un
// escalado llama a `escalationTarget`, no al revés.
export * from './directory';
// The tissue between an answer and something done about it: a drafted action
// waiting on a human. Placed after ./commitments and ./gmail because it reads
// commitment rows to draft from them and binds gmail.send_message to run.
export * from './actions';
// La otra cola, la que ya existía y nadie podía mirar desde el chat: llamadas
// que se pararon a pedir permiso y siguen ahí. Va después de ./actions porque
// se lee igual que aquélla y porque conviene leer juntas las dos cabeceras —
// una explica por qué proponer no se confirma, la otra por qué listar no puede
// decidir. Sólo lee; no registra ninguna escritura.
export * from './approvals';
// Informes: text and charts, read on screen, saved as a snapshot, shareable
// (migration 0079). Placed after ./commitments and ./vehicles because it reads
// both to build its reports; it registers no source of truth of its own.
export * from './reports';
// Tablas que esta empresa se inventa (migración 0115). Van después de
// informes porque son otra forma de guardar una fotografía de trabajo —
// filas, no un informe — y antes de encargos, que ejecutan, no almacenan.
export * from './trackers';
export * from './views';
// Aplicaciones (0208): varias pantallas con roles sobre las mismas tablas y vistas.
export * from './apps';
export * from './table-sync';
export * from './drive-table';
// Programas contables conectados directo (migración 0165): Siigo llena tablas
// de la empresa como las dos de arriba, y además la cartera y los pagos.
export * from './accounting';
// El libro de plata (migración 0172): toda la plata de la empresa en un libro,
// llenado desde el programa contable, los extractos, los pagos, los documentos
// y el chat. Va después de ./payments y ./accounting, que son sus fuentes.
export * from './ledger';
// Un registro por hecho (migración 0249): la regla de identidad entre fuentes y la cola de
// posibles duplicados. Va después de sus fuentes (pagos, contabilidad, libro).
export * from './facts';
// Ventas (migración 0182): cotizaciones → pedidos → facturas electrónicas por
// Siigo o Alegra. Va después de ./accounting, por cuya sesión emite.
export * from './sales';
// La proyección de caja trae sus propias ayudas de fechas y de texto con nombres
// genéricos. En la raíz del paquete mandan las que ya estaban (compromisos y
// reportes), con el mismo significado; las del libro se usan desde adentro.
export { addDays, daysBetween, plural } from './commitments';
export { mondayOf } from './reports';
// Encargos (migration 0089): a job handed over and worked unattended for
// minutes or hours. The EXECUTION engine lives in apps/web/lib/errands, which
// needs Inngest and the orchestrator; what is here is the vocabulary every
// surface shares, the spend ceilings, and the three tools the chat calls by
// name. It reaches ./billing (the plan meter gates commissioning) and ./web
// (its legs search the internet) through direct module imports rather than
// this barrel, so the position of this line does not decide anything.
export * from './errands';
export * from './pipeline';
export * from './plugins';
export * from './meetings';
// WhatsApp is a surface Cortex listens on, not a system it calls. The only
// tools here are the customer-service pair (0185): read the conversations, and
// reply as a person inside one the client opened. See ./whatsapp/index.ts.
export * from './whatsapp';
export * from './cortex';
// Investigación en paralelo (`research.parallel`): una sub-ejecución de SOLO LECTURA por elemento.
export { researchParallel } from './research';
// Tareas en segundo plano (0222): Cortex propone seguir fuera del chat. Motor en apps/web/lib/background-tasks.
export * from './tasks';
export * from './memory';
export * from './security';
// Acciones seguras de repetir (0168): idempotencia + verificación. Sin tools.
export * from './safe-actions';
export * from './chat';
export * from './inbox';
export {
  isPrivateUrl,
  fetchExternalToolManifest,
  callExternalTool,
  fetchEnabledExternalTools,
  syncExternalServerManifest,
} from './external-mcp';
export type {
  ExternalToolManifestEntry,
  ExternalServerRow,
  EnabledExternalServer,
} from './external-mcp';

// Tools a customer defined for themselves, from the app, with no code. Rows of
// `custom_tools` (migration 0067) become ordinary ToolDefs under `custom.<slug>`
// and run through runTool like everything else. Placed after the barrels for
// symmetry with them; it registers nothing, since these tools are per-workspace
// and are built per request rather than at module load.
export * from './custom-tools';

// Semantic tool selection: which of the tools a user may call are worth
// sending the model this turn. Placed after the tool barrels so the registry is
// fully populated, though it takes its candidates as an argument and never
// reads the registry itself — Google Chat and the web chat pass different sets.
export * from './tool-selection';

// What a turn actually handed the model, captured as it happened (migration
// 0080). Placed after ./tool-selection and ./kb because it records what those
// two produced; it calls neither, and holds no tools of its own.
export * from './turn-context';

// How long a turn took and where the time went (migration 0084). Beside the
// capture above rather than inside it: same turn, but a numeric series read in
// aggregate, not a forensic record read one row at a time.
export * from './latency';

// Whether a change made the answers better or worse, with a number (migration
// 0082). Placed last of the library modules because it reads almost all of
// them — the chunker, the embedder, the relevance cuts, the tool ranker, the
// registry — and is read by none of them. Registers no tools: an evaluation the
// agent could run on itself would be one more thing to grade.
export * from './evaluation';

// Side-effect import: registers the sales.draft_proposal composite tool.
// Placed last so the registry + all primitive tools are initialized first.
export { salesDraftProposal } from './composite/sales-draft-proposal';

// The dev-task executor's pure core. Registers no tools — it is a library for
// the Inngest worker that turns a Linear issue into a pull request.
export * from './dev';

// Two modules independently coined `ClaimResult`: an errand being claimed by a
// person, and a dev task being claimed by a worker. Both are legitimate names
// in their own file and neither knows about the other, which is what a flat
// barrel turns into an error (TS2308). The errand one wins the bare name
// because it is the product concept; the executor's is reached from
// `agent-tools/src/dev/claim` by the one worker that needs it, and nothing
// imports either through the barrel today.
export type { ClaimResult } from './errands';

// Plans, consumption and the first ten minutes of a new company (migration
// 0085). Registers no tools: it is what decides whether the rest of them may
// run, and what a workspace is shown about what it has used.
export * from './billing';

export * from './management';

// El registro de trabajo (migración 0174): quién tiene que hacer qué y quién lo
// hizo, llenado desde Gerencia, compromisos, tablas y aprobaciones. Va después
// de ./management, ./commitments, ./trackers y ./approvals, que son sus
// fuentes, y de ./views, donde expone `cortex.trabajo` y `cortex.equipo`.
export * from './work';

// Invitar gente a la empresa desde el chat (`team.invite`). La invitación en sí
// la hace la aplicación, por `ToolContext.inviteTeamMember`.
export * from './team';
// `previousPeriod`: en la raíz manda el de metas (ver work/index.ts).
export { previousPeriod } from './goals';

// El piloto automático (migración 0176): el plan de cada mañana, lo que Cortex
// hace solo y lo que deja para decidir. Va al final: lee de casi todo lo de
// arriba (cartera, banco, libro, procesos, compromisos, trabajo, aprobaciones).
export * from './autopilot';

// «Tu día» (migración 0220): el resumen de la mañana por persona, escrito por reglas.
export * from './briefing';

// Perseguir lo pendiente y aprender de lo recomendado (migración 0177): agrupar
// aprobaciones parecidas, recordar lo que lleva días parado, el resumen diario
// de vencidos y el libro de recomendaciones con lo que pasó después. Al final:
// lee del trabajo, Gerencia, compromisos, acciones y el libro de plata.
export * from './follow-through';

// El calendario tributario (migración 0180): el perfil tributario, el motor
// puro de fechas DIAN/ICA/PILA, la sincronización con los vencimientos y
// `tax.calendar`, `tax.configure`, `tax.mark`. Lee de ./commitments y
// ./directory por módulo directo.
export * from './tax';

// Cuentas por pagar (migración 0181): facturas de proveedor del correo (DIAN
// UBL), la Bandeja y el programa contable; revisión, aprobación, programación
// contra la caja y `payables.*`. Lee de ./ledger, ./clients y ./directory por
// módulo directo.
export * from './payables';

// Inventario y compras (migración 0183): catálogo, libro de existencias con
// costo promedio, reposición y órdenes de compra hasta la factura del
// proveedor. Lee de ./accounting, ./ledger, ./payables (proveedores) y
// ./directory por módulo directo; expone `listProducts` (cotizaciones, 0182) y
// `listOpenPurchaseOrders`/`markPurchaseOrderInvoiced` (cuentas por pagar, 0181).
export * from './inventory';

// Módulos por empresa (migración 0186): el interruptor de cada área. `runTool`
// lo consulta por módulo directo; la app lo lee para el menú, las pantallas,
// la selección de herramientas y el piloto.
export * from './modules';

// La ayuda de Cortex (migración 0190 para soporte; los artículos no van en la
// base): Markdown de apps/web/content/ayuda, búsqueda en memoria y
// `help.search` para contestar «¿cómo uso Cortex?». Lee ./modules por módulo
// directo para esconder la ayuda de un módulo apagado.
export * from './help';

// Estados financieros, presupuesto, pronósticos e informe para socios
// (migración 0191): estado de resultados de caja y balance (del programa
// contable o aproximado) con indicadores trazables; presupuesto contra lo
// real; pronóstico a 12 meses; y el informe mensual con su PDF y su enlace.
// `statements.*`, `budget.*`, `forecast.*`, `board.*`. Leen de ./ledger,
// ./accounting, ./inventory, ./payables, ./management y ./views por módulo
// directo.
export * from './statements';
export * from './budget';
export * from './forecast';
export * from './board';

// SG-SST (migración 0194): estándares mínimos de la Resolución 0312, plan
// anual, actividades con evidencia y accidentes con sus plazos (`sst.*`). La
// nómina propia de la misma migración vive en ./payroll, junto al servicio
// aparte que ya estaba.
export * from './sst';

// Embudo comercial (migración 0193): oportunidades por etapa con pronóstico
// ponderado, actividades, reglas que siguen a las cotizaciones de ./sales,
// riesgo de perder clientes (lee ./clients por módulo directo), análisis
// comercial y encuestas NPS. `crm.*`; `crmWeightedForecast` es la lectura
// para quien pronostica ventas.
export * from './crm';

// Órdenes de servicio y proyectos (migración 0196): tareas (el registro de
// trabajo con `project_id`), horas, costos, hitos de facturación y margen.
// `projects.*`. Lee de ./sales, ./inventory, ./ledger, ./clients y ./work por
// módulo directo; expone `createProjectFromOpportunity` para el embudo (0193)
// y `setLaborRate` para nómina (0194).
export * from './projects';

// Flota y rutas (migración 0196): los vehículos de la empresa con
// mantenimiento, tanqueos, recorridos y costo por km. `fleet.*`; las placas,
// el RUNT y el SIMIT siguen en ./vehicles.
export * from './fleet';

// Cierre contable (migración 0192): registrar en el programa contable (causar
// compras, recibos de caja y pagos a proveedores, siempre con vista previa y
// aprobación) y la lista guiada del cierre del mes con su candado.
// `close.*` y `accounting.write_*`. Lee de ./accounting, ./payables,
// ./payments, ./ledger, ./tax e ./inventory por módulo directo.
export * from './close';

// Contratos y cumplimiento (migración 0195): borradores desde plantillas para
// revisión de un abogado, obligaciones leídas con su frase, aviso previo
// vigilado (`contracts.*`); la lista societaria y legal por perfil, PQRS con
// plazo en días hábiles y procesos judiciales (`compliance.*`). Leen de
// ./commitments, ./doc-expirations, ./documents, ./company, ./tax y
// ./management por módulo directo.
export * from './contracts';
export * from './compliance';
