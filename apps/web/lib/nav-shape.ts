import { type ModuleKey, moduleForRoute } from '@cortex/agent-tools/src/modules/catalog';
import {
  AlarmClock,
  BadgeCheck,
  BarChart3,
  Bell,
  BookOpen,
  Briefcase,
  Building2,
  CalendarCheck,
  CalendarClock,
  Database,
  FileBarChart,
  FileSignature,
  FolderKanban,
  Globe,
  HandCoins,
  Handshake,
  History,
  Home,
  Hourglass,
  IdCard,
  Inbox,
  Landmark,
  LayoutDashboard,
  LayoutGrid,
  LayoutPanelTop,
  LifeBuoy,
  ListChecks,
  MessageCircle,
  MessageSquare,
  MoreHorizontal,
  Package,
  PhoneCall,
  Plug,
  Puzzle,
  Radar,
  Receipt,
  Scale,
  ScrollText,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  Table2,
  Target,
  Truck,
  Users,
  UsersRound,
  Wallet,
  Workflow,
} from 'lucide-react';
import { MODULE } from './browser-shape';
import {
  QUEUE_HREF,
  QUEUE_LABEL,
  WAITING_QUEUES,
  type WaitingCounts,
  type WaitingQueue,
  noticeFromCounts,
} from './waiting-shape';

/**
 * EL RAIL, COMO DATO. LA PINTURA ESTÁ EN `components/nav/Sidebar.tsx`.
 *
 * ===========================================================================
 * QUÉ ESTABA MAL, MEDIDO
 * ===========================================================================
 * El rail llegó a 28 destinos, más Plan y Ajustes abajo. No sobraban enlaces:
 * sobraba que fuera el ÍNDICE COMPLETO DEL PRODUCTO ordenado por cómo está
 * construido el producto, en vez de por lo que alguien hace un martes. Veintiocho
 * filas con el mismo peso significan que ninguna destaca, y una persona usa
 * cinco. Tres cosas concretas:
 *
 *   1. CUATRO FILAS ERAN LA MISMA PREGUNTA. `/approvals`, `/commitments`,
 *      `/actions` y `/errands` son cuatro vistas de «¿qué está parado
 *      esperándome?», y `waiting-shape.ts` ya unifica exactamente esas cuatro
 *      para el aviso del chat y para los contadores de este rail. El producto ya
 *      sabía contestarlo de una vez; el rail lo preguntaba cuatro veces.
 *   2. SEIS FILAS ERAN `adminOnly` y una persona normal no las ve jamás. Era la
 *      sección más larga y estaba ahí por un rol, no por una tarea.
 *   3. RUIDO DE JERARQUÍA: `/integrations/whatsapp` es una subpágina ascendida a
 *      fila propia, y `/orchestrator`, `/dev-work`, `/learning` y `/prospects` no
 *      se abren en una semana normal.
 *
 * ===========================================================================
 * LA FORMA NUEVA, Y LO QUE NO CAMBIA
 * ===========================================================================
 * Un bloque corto arriba — Chat, Te espera, Brain Knowledge —, «Todo» con el
 * resto dentro, y «La empresa» aparte y plegada. NO DESAPARECE NI UN DESTINO:
 * siguen estando, y `nav-shape.test.ts` lo comprueba sumando la unión de todo lo
 * que este archivo devuelve. La diferencia es cuántos hay que mirar para
 * encontrar el tuyo. El chat es el producto; Brain Knowledge es el archivo; lo
 * demás se abre desde el chat o desde «Todo».
 *
 * ===========================================================================
 * POR QUÉ ESTO ES UN `.ts` Y NO VIVE EN EL COMPONENTE
 * ===========================================================================
 * Porque la propiedad que de verdad importa —que ningún destino se pierda por el
 * camino— es una propiedad de la ESTRUCTURA, y el runner de pruebas de esta app
 * corre en Node sin DOM (`vitest.config.ts`, `environment: 'node'`). Con la lista
 * dentro del `.tsx` la única manera de comprobarlo sería renderizar, que aquí no
 * se puede; con la lista aquí es una función pura y una prueba de tres líneas.
 * Es la misma disciplina que `actions-shape.ts`, `commitments-shape.ts` o
 * `browser-shape.ts` ya siguen.
 *
 * Los iconos entran porque son componentes sin estado y `panels/shape.ts` ya los
 * importa por lo mismo. Nada de aquí toca la base de datos ni el barril de
 * `@cortex/agent-tools`: el catálogo de módulos (0186) entra por su ruta
 * directa porque es sólo datos, igual que `ledger/forecast-shared`.
 *
 * ===========================================================================
 * LO QUE NO ESTÁ EN EL RAIL, Y CÓMO SE LLEGA
 * ===========================================================================
 * Tres destinos se alcanzan sólo desde la paleta (⌘K, o la fila «Buscar» que
 * está arriba del rail para que la paleta no sea un secreto) y desde una puerta
 * en la pantalla en la que ya estás:
 *
 *   /tools       → desde Inicio («Atajos») y desde la paleta.
 *   /agents      → desde /tools, que es donde vas cuando una herramienta está
 *                  frenada y la respuesta es qué agente puede llamarla.
 *   /evaluation  → desde /learning, en una acción de la cabecera. Son causa y
 *                  medida: una dice qué cambió Cortex de sí mismo, la otra si
 *                  las respuestas mejoraron.
 *   /orchestrator, /dev-work, /mcp-tokens, /learning
 *                → sólo paleta. Son el vocabulario de quien construye Cortex,
 *                  no el del martes. Un gerente colombiano no tiene un
 *                  orquestador; tiene WhatsApp y cartera.
 *
 * /conversations colgaba de la lista de hilos que vivía en este rail. Los hilos
 * se mudaron a la cabecera del propio chat (ver `ThreadHistory`) y el archivo se
 * fue con ellos — es el archivo del chat, no su hermano.
 *
 * ===========================================================================
 * CADA ETIQUETA ES LA PALABRA QUE USA SU PROPIA PANTALLA
 * ===========================================================================
 * Sin traducir a propósito: Chat y WhatsApp se leen igual en español, Brain
 * Knowledge es el nombre del producto para eso, y Conectar Claude nombra un
 * producto ajeno. Los ENCABEZADOS DE SECCIÓN son la excepción y hablan en
 * primera persona: esto se vende como un gerente para tu empresa, no como una
 * caja de herramientas, y el rail es el primer sitio donde esa promesa se hace o
 * se deja caer en silencio. «Automático», «Seguimiento», «Conexiones» son
 * categorías de software; «Lo que hago solo», «Cómo vamos», «De dónde saco todo»
 * son cosas que diría un gerente de su propia semana.
 */

/** Lo poco que un icono necesita ser para que el rail lo dibuje. */
type NavIcon = React.ComponentType<{ className?: string; strokeWidth?: number }>;

export interface NavItem {
  href: string;
  label: string;
  icon: NavIcon;
  /**
   * Dibuja un contador vivo a la derecha. Son exactamente las cuatro colas de
   * `waiting-shape.ts` — las únicas cuatro pantallas del producto que guardan
   * trabajo parado esperando a una persona.
   */
  signal?: WaitingQueue | 'pilot';
  /**
   * Escondida para todo el mundo menos un admin de la organización.
   *
   * Vivía en la sección, y «La empresa» la llevaba por sus seis filas. Fue
   * verdad hasta que apareció una fila que todo el mundo debería poder ABRIR y
   * sólo un admin CAMBIAR — los datos de la empresa, que son la razón por la que
   * Cortex contesta como contesta. Bajar la bandera un nivel dice lo mismo de
   * las seis viejas y deja que la séptima diga otra cosa.
   */
  adminOnly?: boolean;
}

export interface NavSection {
  id: string;
  label: string;
  items: NavItem[];
}

// ===========================================================================
// EL BLOQUE FIJO: LO QUE SE APRENDE CON LAS MANOS
// ===========================================================================
// Chat, Te espera y Brain Knowledge, en ese orden, siempre. El chat es el
// producto; Brain Knowledge es el archivo de la empresa, la única otra
// superficie de primera. Inicio vive en «Todo»: sigue existiendo, ya no es la
// puerta. Mover un destino al que alguien ya está apuntando con el dedo es el
// peor cambio que se le puede hacer a un menú, y por eso estas filas están
// fuera de cualquier negociación de uso.

/** Sigue existiendo. Ya no es la puerta: `/` autentica hacia `/chat`. */
export const HOME: NavItem = { href: '/dashboard', label: 'Inicio', icon: LayoutDashboard };
export const CHAT: NavItem = { href: '/chat', label: 'Chat', icon: MessageSquare };
/**
 * Llamadas: la sala de las reuniones en las que Cortex está metido AHORA. Va
 * fija debajo del chat porque una llamada en vivo no se busca: se abre y se
 * deja a la vista mientras pasa.
 */
export const CALLS: NavItem = { href: '/calls', label: 'Llamadas', icon: PhoneCall };
export const BRAIN: NavItem = { href: '/kb', label: 'Cerebro', icon: BookOpen };
export const FEED: NavItem = { href: '/feed', label: 'Bandeja de archivos', icon: Inbox };
export const MANAGEMENT: NavItem = { href: '/management', label: 'Gerencia', icon: Briefcase };
export const SETUP: NavItem = { href: '/onboarding', label: 'Puesta en marcha', icon: Settings };
/** Tableros, portales y formularios armados hablando (migración 0156). Fija
 * junto a Chat y Gerencia: enterrada en «Herramientas» nadie la encontraba. */
export const VIEWS: NavItem = { href: '/views', label: 'Vistas', icon: LayoutPanelTop };
/** Aplicaciones (0208): varias pantallas con roles, para operarios y clientes que no son «del equipo». */
export const APPS: NavItem = { href: '/apps', label: 'Aplicaciones', icon: LayoutGrid };
/**
 * «Hoy»: el plan del día de Cortex (/piloto). Su contador son las cosas que dejó
 * esperando una decisión; no es una de las cuatro colas de «Te espera».
 */
export const PILOT: NavItem = { href: '/piloto', label: 'Hoy', icon: Sun, signal: 'pilot' };
/** Todo lo que Cortex hizo, en frases (/actividad). */
export const ACTIVITY: NavItem = { href: '/actividad', label: 'Lo que hizo Cortex', icon: History };
export const NOTIFICATIONS: NavItem = { href: '/notifications', label: 'Avisos', icon: Bell };
export const TRACKERS: NavItem = { href: '/trackers', label: 'Tablas', icon: Table2 };
/**
 * EL BLOQUE DE ARRIBA, en el orden en que se lee. «Te espera» (las cuatro colas,
 * una sola fila que se despliega) entra justo detrás de `WAITING_AFTER`.
 * Puesta en marcha ya no está aquí: es una tarjeta al pie mientras falte.
 */
export const PINNED: NavItem[] = [CHAT, PILOT, VIEWS, APPS, TRACKERS, BRAIN];
export const WAITING_AFTER = PILOT.href;
/** Procesos listos para activar: la puerta del autoservicio. */
export const PROCESSES: NavItem = { href: '/procesos', label: 'Procesos', icon: Sparkles };

const QUEUE_ICON: Record<WaitingQueue, NavIcon> = {
  approvals: Inbox,
  commitments: CalendarClock,
  actions: Send,
  errands: Briefcase,
};

/**
 * LAS CUATRO COLAS, DERIVADAS DE `waiting-shape.ts` Y NO COPIADAS.
 *
 * El orden es el de `WAITING_QUEUES`, que no es alfabético sino DE RELOJ: una
 * aprobación expira en minutos y un encargo atascado lleva días parado. Las
 * etiquetas y los hrefs salen de allí por la misma razón por la que el aviso del
 * chat y el contador del rail salen del mismo conteo — para que no puedan
 * discrepar mientras alguien renombra una pantalla.
 */
export const WAITING_ITEMS: NavItem[] = WAITING_QUEUES.map((queue) => ({
  href: QUEUE_HREF[queue],
  label: QUEUE_LABEL[queue],
  icon: QUEUE_ICON[queue],
  signal: queue,
}));

export const WAITING_LABEL = 'Te espera';
export const WAITING_ICON: NavIcon = Hourglass;

/**
 * A DÓNDE LLEVA LA FILA «TE ESPERA», Y POR QUÉ NO ES UNA PANTALLA NUEVA.
 *
 * A la PRIMERA COLA NO VACÍA en el orden de reloj. Inventar una pantalla que
 * junte las cuatro sería construir un quinto sitio para no elegir entre cuatro;
 * elegir por ese orden no es adivinar, es la misma decisión que
 * `waiting-panel.ts` ya defiende por escrito para el aviso del chat.
 *
 * Con todo vacío lleva a Aprobaciones, que es la primera del orden y cuyo vacío
 * («Nada esperando permiso») es exactamente la respuesta que buscaba quien pulsó
 * una fila sin insignia.
 */
export function waitingHref(counts: WaitingCounts): string {
  return noticeFromCounts(counts).queues[0]?.href ?? QUEUE_HREF[WAITING_QUEUES[0]];
}

// ===========================================================================
// LO QUE VA DENTRO DE «TODO»
// ===========================================================================
// El resto del producto, agrupado. Nada se esconde para siempre: lo que no
// está arriba sigue estando aquí, a un clic. Las plazas ganadas por uso se
// fueron — competían con el chat por la mirada, y el chat es el producto.
export const SECTIONS: NavSection[] = [
  {
    // Lo de todos los días que no es una puerta de arriba.
    id: 'today',
    label: 'Mi día',
    items: [MANAGEMENT, HOME, CALLS, FEED, NOTIFICATIONS, ACTIVITY],
  },
  {
    // Clientes es el eje del que cuelga el resto del producto (migración 0075):
    // una pregunta sobre un cliente empieza aquí y se sigue hasta el correo, la
    // reunión o el vencimiento. La cartera vive en su sección financiera.
    id: 'work',
    label: 'Clientes y ventas',
    items: [
      { href: '/clients', label: 'Clientes', icon: Building2 },
      // Cotizaciones → pedidos → facturas electrónicas (0182).
      { href: '/ventas', label: 'Ventas', icon: Receipt },
      // El embudo comercial (0193): negocios, seguimiento, clientes que se van, encuestas.
      { href: '/comercial', label: 'Embudo comercial', icon: Handshake },
      { href: '/prospects', label: 'Prospectos', icon: Radar },
    ],
  },
  {
    id: 'finance',
    label: 'Plata',
    items: [
      { href: '/finance', label: 'Resumen financiero', icon: Wallet },
      { href: '/payments', label: 'Cartera y pagos', icon: Wallet },
      // Poner la contabilidad al día: qué falta, en orden, y qué hacer con cada cosa.
      { href: '/al-dia', label: 'Contabilidad al día', icon: ListChecks },
      // Cuentas por pagar (0181): facturas de proveedor, aprobación y programa de pagos.
      { href: '/pagar', label: 'Por pagar', icon: HandCoins },
      { href: '/inventario', label: 'Inventario y compras', icon: Package },
      // El calendario tributario (0180): las fechas con la DIAN, el ICA y la PILA.
      { href: '/impuestos', label: 'Impuestos', icon: Landmark },
      // Estados financieros, presupuesto e informe para socios (0191).
      { href: '/estados', label: 'Estados financieros', icon: FileBarChart },
      { href: '/presupuesto', label: 'Presupuesto', icon: Target },
      { href: '/informe-socios', label: 'Informe para socios', icon: ScrollText },
    ],
  },
  {
    // Proyectos y flota son de módulos que muchas empresas tienen apagados;
    // apagados no dejan el encabezado colgando.
    id: 'operations',
    label: 'Operación',
    items: [
      { href: '/proyectos', label: 'Proyectos', icon: FolderKanban },
      { href: '/flota', label: 'Flota', icon: Truck },
      // Documentos que vencen (0184): SOAT, pólizas, licencias y contratos.
      { href: '/documentos-vencen', label: 'Documentos que vencen', icon: CalendarClock },
    ],
  },
  {
    // La gente de la empresa y cómo va su trabajo. `/team` es la puerta de quien
    // reparte el trabajo; quien no ve al equipo cae en «Mi semana».
    id: 'people',
    label: 'Mi equipo',
    items: [
      { href: '/team', label: 'Equipo', icon: UsersRound },
      { href: '/team/yo', label: 'Mi semana', icon: CalendarCheck },
      { href: '/goals', label: 'Metas', icon: Target },
      { href: '/nomina', label: 'Nómina', icon: Wallet },
      { href: '/sst', label: 'SG-SST', icon: ShieldCheck },
    ],
  },
  {
    // Contratos y cumplimiento (0195): los papeles con obligaciones, las PQRS y los procesos.
    id: 'legal',
    label: 'Legal',
    items: [
      { href: '/contratos', label: 'Contratos', icon: FileSignature },
      { href: '/cumplimiento', label: 'Cumplimiento', icon: Scale },
    ],
  },
  {
    id: 'automation',
    label: 'Lo que hago solo',
    items: [
      PROCESSES,
      // La etiqueta viene de `browser-shape` para que pantalla, paleta y catálogo no se separen.
      { href: '/browser', label: MODULE.label, icon: Globe },
      { href: '/schedules', label: 'Rutinas', icon: AlarmClock },
      { href: '/activations', label: 'Activaciones', icon: BadgeCheck },
      { href: '/pipelines', label: 'Flujos', icon: Workflow },
      { href: '/plugins', label: 'Plugins', icon: Puzzle },
      { href: '/reports', label: 'Informes', icon: FileBarChart },
    ],
  },
  {
    // Brain Knowledge subió al bloque fijo. Aquí quedan las fuentes que se conectan.
    id: 'sources',
    label: 'De dónde saco todo',
    items: [
      { href: '/integrations', label: 'Datos y conexiones', icon: Plug },
      { href: '/integrations/whatsapp', label: 'WhatsApp', icon: MessageCircle },
    ],
  },
];

/**
 * ADMINISTRACIÓN, APARTE Y PLEGADA.
 *
 * Seis de sus siete filas son sólo de admin, así que para la mayoría de la gente
 * esta sección era la más larga del rail y estaba entera vacía. Fuera de «Todo»
 * y no dentro porque no es «el resto del producto»: es otra conversación, la de
 * cómo está montada la empresa, y quien la abre no está buscando una pantalla
 * cualquiera.
 *
 * El grupo se dibuja igual para todo el mundo aunque a un no-admin le quede una
 * sola fila dentro. El rail tiene la misma forma para toda la empresa, que es lo
 * que permite que alguien le diga a otro «está en La empresa» y acierte.
 */
export const COMPANY: NavSection = {
  id: 'company',
  label: 'La empresa',
  items: [
    // LA ÚNICA FILA DE ESTA SECCIÓN QUE VE TODO EL MUNDO, Y ESTÁ ARGUMENTADO.
    //
    // Lo que hay detrás no es una pantalla de administración: es lo que Cortex
    // cree sobre la empresa, y va entero en cada respuesta que le da a
    // cualquiera. Esconderlo de quien no es admin esconde la EXPLICACIÓN de las
    // respuestas que esa persona recibe todo el día — y deja como única salida
    // preguntárselo al propio Cortex, que es justo el testigo cuya versión se
    // querría contrastar.
    //
    // Escribir sí es de admin, y eso se hace cumplir en el servidor (la página y
    // sus acciones comprueban el rol), no escondiendo el enlace.
    { href: '/company', label: 'Datos de la empresa', icon: IdCard },
    { href: '/admin/users', label: 'Personas', icon: Users, adminOnly: true },
    { href: '/admin/teams', label: 'Equipos', icon: UsersRound, adminOnly: true },
    { href: '/admin/usage', label: 'Uso', icon: BarChart3, adminOnly: true },
    { href: '/admin/audit', label: 'Auditoría', icon: ScrollText, adminOnly: true },
    { href: '/admin/gobierno', label: 'Gobierno de la IA', icon: Landmark, adminOnly: true },
    { href: '/admin/security', label: 'Seguridad', icon: ShieldCheck, adminOnly: true },
    { href: '/admin/acceso', label: 'Acceso de la empresa', icon: Building2, adminOnly: true },
    // Lo que Cortex puede hacer sin preguntar. Vive junto a Seguridad porque es
    // la misma conversación vista desde el otro lado: una dice qué se le impidió,
    // la otra qué se le permitió de antemano.
    { href: '/admin/mandates', label: 'Sin preguntar', icon: BadgeCheck, adminOnly: true },
  ],
};

export const COMPANY_ICON: NavIcon = Landmark;
export const ALL_LABEL = 'Todo';
export const ALL_ICON: NavIcon = MoreHorizontal;

/**
 * El pie del rail, FUERA de la zona que scrollea.
 *
 * Plan y consumo va al lado de Ajustes y no dentro de La empresa: lo que un
 * espacio de trabajo lleva gastado y lo que está a punto de agotarse no es el
 * informe de un administrador, es lo que necesita encontrar cualquiera que se
 * pregunte «¿por qué se paró Cortex?».
 */
export const FOOTER: NavItem[] = [
  { href: '/plan', label: 'Plan y consumo', icon: Receipt },
  { href: '/settings', label: 'Ajustes', icon: Settings },
  // El centro de ayuda (y «Escribir a soporte»). Al pie, junto a Ajustes: es
  // a donde se va cuando algo no se entiende, en cualquier pantalla. La ayuda
  // de la pantalla abierta está además en el «?» de la barra de arriba.
  { href: '/ayuda', label: 'Ayuda', icon: LifeBuoy },
];

/** Destinos que podrían haber subido al bloque fijo. El rail ya no los sube. */
export const QUICK_CANDIDATES: NavItem[] = SECTIONS.flatMap((section) => section.items);

/**
 * Vacío a propósito. El bloque ganado por uso competía con el chat por la
 * mirada, y el chat es el producto. `buildRail` sigue aceptando una lista para
 * no romper las pruebas de que un destino no se pierde si alguien la pasa; el
 * rail dibuja siempre `[]`.
 */
export const DEFAULT_QUICK: string[] = [];

// ===========================================================================
// MÓDULOS APAGADOS (0186)
// ===========================================================================
// Una empresa que apagó un módulo no ve sus pantallas en ningún menú. La lista
// llega del servidor (una lectura en el shell) como arreglo de claves, que es
// lo que se puede pasar a un componente cliente. Vacía = nada se esconde, que
// es lo que dibuja `everyDestination` para la prueba de cobertura.

/** ¿Este destino se ve con estos módulos apagados? Lo que no es de ningún módulo, siempre. */
export function routeVisible(href: string, modulesOff: readonly ModuleKey[] = []): boolean {
  if (modulesOff.length === 0) return true;
  const m = moduleForRoute(href.split('?')[0] ?? href);
  return !m || !modulesOff.includes(m.key);
}

function visibleItems<T extends { href: string }>(
  items: readonly T[],
  modulesOff: readonly ModuleKey[],
): T[] {
  return items.filter((item) => routeVisible(item.href, modulesOff));
}

/** El rail entero, ya resuelto: lo que el componente sólo tiene que dibujar. */
export interface Rail {
  /** El bloque de arriba (Chat, Hoy, Vistas…). «Te espera» entra tras `WAITING_AFTER`. */
  pinned: NavItem[];
  /**
   * «Puesta en marcha», sólo mientras falte: el componente la dibuja como una
   * tarjeta de progreso al pie, no como fila. `null` cuando ya está completa.
   */
  setup: NavItem | null;
  /** Las cuatro colas, dentro del desplegable de «Te espera». */
  waiting: NavItem[];
  /** Las plazas ganadas, en el orden diseñado y no en el del ranking. */
  quick: NavItem[];
  /** Lo que queda, dentro de «Todo». Sin las secciones que se quedaron vacías. */
  rest: NavSection[];
  /** Cuántos destinos hay dentro de «Todo». Es lo que dibuja su cifra. */
  restCount: number;
  /** «La empresa», ya filtrada por rol. */
  company: NavSection;
  footer: NavItem[];
}

/**
 * El rail para esta persona.
 *
 * PURA. `quick` viene de fuera (lo decide `nav-usage.ts` con lo que hay en el
 * navegador) porque esta función no puede leer `localStorage`: la dibuja también
 * el servidor, y el primer pintado tiene que ser el orden diseñado.
 *
 * El bloque ganado se devuelve EN EL ORDEN DISEÑADO, no en el del ranking. Que
 * un destino esté arriba lo decide el uso; en qué posición aparece, no. Si el
 * orden siguiera al ranking, las cinco filas cambiarían de sitio entre sí cada
 * pocos clics y el bloque dejaría de poder aprenderse — que es justo lo que este
 * rail intenta comprar.
 */
export function buildRail(
  quick: string[],
  admin: boolean,
  /** Módulos que la empresa apagó (0186): sus pantallas no salen. */
  modulesOff: readonly ModuleKey[] = [],
  /** La puesta en marcha ya está completa: la tarjeta no sale. */
  setupDone = false,
): Rail {
  const chosen = new Set(quick);
  const rest = SECTIONS.map((section) => ({
    ...section,
    items: visibleItems(section.items, modulesOff).filter((item) => !chosen.has(item.href)),
  })).filter((section) => section.items.length > 0);

  return {
    pinned: visibleItems(PINNED, modulesOff),
    setup: setupDone ? null : SETUP,
    waiting: WAITING_ITEMS,
    quick: visibleItems(QUICK_CANDIDATES, modulesOff).filter((item) => chosen.has(item.href)),
    rest,
    restCount: rest.reduce((n, section) => n + section.items.length, 0),
    company: {
      ...COMPANY,
      items: visibleItems(COMPANY.items, modulesOff).filter((i) => !i.adminOnly || admin),
    },
    footer: visibleItems(FOOTER, modulesOff),
  };
}

/** Cada destino que el rail alcanza, para quien pueda verlos todos. */
export function everyDestination(): string[] {
  const rail = buildRail([], true);
  return [
    ...rail.pinned,
    ...(rail.setup ? [rail.setup] : []),
    ...rail.waiting,
    ...rail.rest.flatMap((s) => s.items),
    ...rail.company.items,
    ...rail.footer,
  ].map((item) => item.href);
}

// ===========================================================================
// LA NAVEGACIÓN PRINCIPAL DEL AUTOSERVICIO
// ===========================================================================
// El diseño de autoservicio ordena el producto por lo que alguien hace, no por
// cómo está construido: Inicio, Chat, Procesos, Vistas, Datos y Equipo. Seis
// puertas grandes arriba del rail (y cuatro en la barra del teléfono). Todo lo
// demás — las colas de «Te espera», finanzas, fuentes, herramientas, la
// administración — sigue entero en «Más» y en la paleta: esta lista NO
// sustituye a `buildRail`, se pinta encima.
//
// `match` dice qué direcciones encienden la puerta. «Datos» no es una pantalla
// sino un grupo — tablas, feed, Brain Knowledge e integraciones — y aterriza en
// Integraciones, que es donde se conecta lo que luego aparece en las otras tres.

export interface PrimaryItem extends NavItem {
  /** Prefijos (en frontera de segmento) que marcan esta puerta como activa. */
  match: string[];
}

export const DATA: NavItem = { href: '/integrations', label: 'Datos', icon: Database };

export function primaryNav({
  admin,
  founder,
  modulesOff = [],
}: {
  /** Admin de la organización: Equipo abre cómo va el trabajo de todo el equipo. */
  admin: boolean;
  /** Fundador de una empresa: también ve a todo el equipo. */
  founder: boolean;
  /** Módulos que la empresa apagó (0186): sus puertas no salen. */
  modulesOff?: readonly ModuleKey[];
}): PrimaryItem[] {
  // Todos tienen Equipo: quien reparte el trabajo ve al equipo entero (/team,
  // con «Personas y accesos» en su cabecera); los demás, «Mi semana».
  // Con el módulo Equipo apagado, quien administra sigue teniendo la puerta a
  // las personas y sus accesos; a los demás se les va.
  const team = modulesOff.includes('team')
    ? admin
      ? '/admin/users'
      : '/team/yo'
    : admin || founder
      ? '/team'
      : '/team/yo';
  return visibleItems<PrimaryItem>(
    [
      { ...HOME, icon: Home, match: ['/dashboard'] },
      { ...CHAT, match: ['/chat'] },
      { ...PROCESSES, match: ['/procesos'] },
      { ...VIEWS, match: ['/views'] },
      { ...APPS, match: ['/apps'] },
      { ...DATA, match: ['/integrations', '/trackers', '/feed', '/kb'] },
      { href: team, label: 'Equipo', icon: Users, match: ['/admin', '/team'] },
    ],
    modulesOff,
  );
}

/** ¿Esta dirección enciende esta puerta? `/chat/global` es la consola multiempresa, no el chat. */
export function primaryActive(path: string, item: PrimaryItem): boolean {
  if (item.href === '/chat' && path.startsWith('/chat/global')) return false;
  return item.match.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

// ===========================================================================
// LA BARRA DE ABAJO DEL TELÉFONO
// ===========================================================================
// Hoy, Chat, Aplicaciones y Vistas; «Más» (un botón, no un destino) abre el
// menú lateral completo, que trae todo lo demás. «Te espera» ya no es una
// pestaña: sus colas viven dentro de Hoy (pestañas del área).

/** Lo que enciende la pestaña «Hoy»: el plan del día y las pantallas que cuelgan de él. */
const HOY_MATCH = [
  '/piloto',
  '/approvals',
  '/commitments',
  '/actions',
  '/actividad',
  '/notifications',
  '/dashboard',
];

export function mobileTabs(modulesOff: readonly ModuleKey[] = []): PrimaryItem[] {
  return visibleItems<PrimaryItem>(
    [
      { ...PILOT, match: HOY_MATCH },
      { ...CHAT, match: ['/chat'] },
      { ...APPS, match: ['/apps'] },
      { ...VIEWS, match: ['/views'] },
    ],
    modulesOff,
  );
}

// ===========================================================================
// LA FORMA «V2»: UNAS DOCE ENTRADAS, ÁREAS CON PESTAÑAS Y UN SOLO MENÚ DE CUENTA
// ===========================================================================
// El rail pasa de ~25 filas a unas doce: arriba lo fundamental (Hoy, Chat,
// Aplicaciones, Vistas, Reportes), «Favoritos» que cada persona fija, «Mi
// empresa» con cinco áreas, y el menú de la cuenta, que junta lo de configurar.
// NO SE QUITA NADA: cada pantalla que el rail viejo alcanzaba es ahora
//   · una PESTAÑA de su área (`AREAS`, que dibuja `AreaTabs` arriba de la página),
//   · una entrada del menú de la cuenta (`ACCOUNT`), o
//   · la tarjeta de «Puesta en marcha» / «Todas mis empresas».
// `nav-shape.test.ts` lo comprueba contra la lista de rutas del rail anterior.
// Cada ruta tiene UN área dueña (`tabs`); `also` sólo repite una pestaña en otra
// área (Encargos en Hoy, Estados financieros en Reportes) sin cambiarle el dueño.

export type AreaId =
  | 'today'
  | 'chat'
  | 'finance'
  | 'clients'
  | 'operations'
  | 'team'
  | 'reports'
  | 'data';
export type Tone = 'primary' | 'rose' | 'emerald' | 'amber' | 'sky';

export interface AreaDef {
  id: AreaId;
  label: string;
  letter: string;
  tone: Tone;
  /** Las pantallas que SON de esta área. El orden es el de las pestañas. */
  tabs: NavItem[];
  /** Pestañas que se repiten aquí pero son de otra área. */
  also?: NavItem[];
}

const tab = (
  href: string,
  label: string,
  icon: NavIcon,
  extra: Partial<NavItem> = {},
): NavItem => ({
  href,
  label,
  icon,
  ...extra,
});

const QUEUE = Object.fromEntries(WAITING_ITEMS.map((item) => [item.href, item])) as Record<
  string,
  NavItem
>;
const ERRANDS: NavItem = tab('/errands', 'Encargos', Briefcase, { signal: 'errands' });
const ESTADOS: NavItem = tab('/estados', 'Estados financieros', FileBarChart);

export const AREAS: AreaDef[] = [
  {
    id: 'today',
    label: 'Hoy',
    letter: '★',
    tone: 'amber',
    tabs: [
      PILOT,
      QUEUE['/approvals'] as NavItem,
      QUEUE['/actions'] as NavItem,
      QUEUE['/commitments'] as NavItem,
      ACTIVITY,
      NOTIFICATIONS,
      tab('/dashboard', 'Inicio', LayoutDashboard),
      tab('/piloto/panel', 'Panel del piloto', Sun),
    ],
    also: [ERRANDS],
  },
  {
    id: 'chat',
    label: 'Chat',
    letter: 'C',
    tone: 'primary',
    tabs: [
      tab('/chat', 'Chat', MessageSquare),
      CALLS,
      tab('/conversations', 'Conversaciones', History),
    ],
  },
  {
    id: 'finance',
    label: 'Plata',
    letter: '$',
    tone: 'primary',
    tabs: [
      tab('/finance', 'Resumen financiero', Wallet),
      tab('/payments', 'Cartera y pagos', Wallet),
      tab('/pagar', 'Por pagar', HandCoins),
      tab('/impuestos', 'Impuestos', Landmark),
      tab('/al-dia', 'Contabilidad al día', ListChecks),
      tab('/cierre', 'Cierre contable', CalendarCheck),
      ESTADOS,
      tab('/presupuesto', 'Presupuesto', Target),
      tab('/nomina', 'Nómina', Wallet),
    ],
  },
  {
    id: 'clients',
    label: 'Clientes y ventas',
    letter: 'C',
    tone: 'rose',
    tabs: [
      tab('/clients', 'Clientes', Building2),
      tab('/ventas', 'Ventas', Receipt),
      tab('/comercial', 'Embudo comercial', Handshake),
      tab('/prospects', 'Prospectos', Radar),
      tab('/contratos', 'Contratos', FileSignature),
    ],
  },
  {
    id: 'operations',
    label: 'Operación',
    letter: 'O',
    tone: 'emerald',
    tabs: [
      PROCESSES,
      tab('/schedules', 'Rutinas', AlarmClock),
      tab('/activations', 'Activaciones', BadgeCheck),
      tab('/pipelines', 'Flujos', Workflow),
      tab('/plugins', 'Plugins', Puzzle),
      ERRANDS,
      tab('/proyectos', 'Proyectos', FolderKanban),
      tab('/flota', 'Flota', Truck),
      tab('/inventario', 'Inventario y compras', Package),
      tab('/documentos-vencen', 'Documentos que vencen', CalendarClock),
      tab('/cumplimiento', 'Cumplimiento', Scale),
      tab('/sst', 'SG-SST', ShieldCheck),
      // La etiqueta viene de `browser-shape` para que pantalla, paleta y catálogo no se separen.
      tab('/browser', MODULE.label, Globe),
    ],
  },
  {
    id: 'team',
    label: 'Equipo',
    letter: 'E',
    tone: 'amber',
    tabs: [
      tab('/team', 'Equipo', UsersRound),
      tab('/team/yo', 'Mi semana', CalendarCheck),
      tab('/goals', 'Metas', Target),
      MANAGEMENT,
    ],
  },
  {
    id: 'reports',
    label: 'Reportes',
    letter: 'R',
    tone: 'sky',
    tabs: [
      tab('/reports', 'Informes', FileBarChart),
      tab('/informe-socios', 'Informe para socios', ScrollText),
    ],
    also: [ESTADOS],
  },
  {
    id: 'data',
    label: 'Datos',
    letter: 'D',
    tone: 'sky',
    tabs: [TRACKERS, BRAIN, FEED],
  },
];

/** Las áreas que salen bajo «Mi empresa», en orden. Hoy, Chat y Reportes son puertas de arriba. */
export const COMPANY_AREAS: AreaId[] = ['finance', 'clients', 'operations', 'team', 'data'];

export function areaById(id: AreaId): AreaDef {
  const area = AREAS.find((a) => a.id === id);
  if (!area) throw new Error(`área desconocida: ${id}`);
  return area;
}

function under(path: string, href: string): boolean {
  return path === href || path.startsWith(`${href}/`);
}

/**
 * El área DUEÑA de una dirección: la de la pestaña cuyo href es el prefijo más
 * largo (`/team/yo` gana a `/team`). Una dirección sin dueño no lleva pestañas.
 */
export function areaFor(path: string): { area: AreaDef; tab: NavItem } | null {
  let best: { area: AreaDef; tab: NavItem } | null = null;
  for (const area of AREAS) {
    for (const t of area.tabs) {
      if (under(path, t.href) && (!best || t.href.length > best.tab.href.length)) {
        best = { area, tab: t };
      }
    }
  }
  return best;
}

export interface AreaTabsView {
  area: AreaDef;
  /** Las pestañas visibles para esta persona, con el módulo apagado ya fuera. */
  tabs: NavItem[];
  /** El href de la pestaña activa (la más específica que cubre la dirección). */
  active: string | null;
}

/** Las pestañas que `AreaTabs` dibuja para esta dirección; `null` si no pertenece a ningún área. */
export function areaTabsFor(
  path: string,
  opts: { admin: boolean; modulesOff?: readonly ModuleKey[] },
): AreaTabsView | null {
  const found = areaFor(path);
  if (!found) return null;
  const off = opts.modulesOff ?? [];
  // «Chat» y «Hoy» no se dibujan como barra si no hay al menos una hermana.
  const tabs = visibleItems([...found.area.tabs, ...(found.area.also ?? [])], off).filter(
    (t) => !t.adminOnly || opts.admin,
  );
  const owned = tabs.filter((t) => under(path, t.href));
  const active =
    owned.sort((a, b) => b.href.length - a.href.length)[0]?.href ?? found.tab.href ?? null;
  return { area: found.area, tabs, active };
}

/** Cuántas cosas esperan en cada pestaña con señal barata. Sólo entran las que son > 0. */
export interface TabCountsInput {
  approvals?: number;
  actions?: number;
  commitments?: number;
  errands?: number;
  /** Facturas por cobrar ya vencidas (Cartera y pagos). */
  overdueReceivables?: number;
  /** Facturas de proveedor que esperan revisión o aprobación (Por pagar). */
  payablesToReview?: number;
}

export function tabCountsFrom(input: TabCountsInput): Record<string, number> {
  const pairs: Array<[string, number | undefined]> = [
    ['/approvals', input.approvals],
    ['/actions', input.actions],
    ['/commitments', input.commitments],
    ['/errands', input.errands],
    ['/payments', input.overdueReceivables],
    ['/pagar', input.payablesToReview],
  ];
  const out: Record<string, number> = {};
  for (const [href, n] of pairs) if (n && n > 0 && Number.isFinite(n)) out[href] = Math.round(n);
  return out;
}

/** La señal de una pestaña pide mirar ya (rosa: vencido) o es una cola (ámbar). */
export const TAB_COUNT_TONE: Record<string, 'rose' | 'amber'> = {
  '/payments': 'rose',
};

// ---------------------------------------------------------------------------
// El menú de la cuenta
// ---------------------------------------------------------------------------

export interface AccountGroup {
  id: string;
  label: string;
  icon: NavIcon;
  /** Si el grupo tiene una sola entrada visible, la fila va directo a ella. */
  items: NavItem[];
}

/**
 * «Tu cuenta»: todo lo de configurar en un solo menú. Lo que es sólo de admin
 * sigue siéndolo (los servidores de /admin lo vuelven a exigir).
 */
export const ACCOUNT: AccountGroup[] = [
  {
    id: 'settings',
    label: 'Ajustes de la empresa',
    icon: Settings,
    items: [
      { href: '/settings', label: 'Ajustes', icon: Settings },
      { href: '/company', label: 'Datos de la empresa', icon: IdCard },
      { href: '/settings/modulos', label: 'Módulos', icon: LayoutGrid },
    ],
  },
  {
    id: 'connections',
    label: 'Conexiones',
    icon: Plug,
    items: [
      { href: '/integrations', label: 'Datos y conexiones', icon: Plug },
      { href: '/integrations/whatsapp', label: 'WhatsApp', icon: MessageCircle },
      { href: '/mcp-tokens', label: 'Usar desde Claude o ChatGPT', icon: Plug },
    ],
  },
  {
    id: 'people',
    label: 'Personas y permisos',
    icon: Users,
    items: [
      { href: '/admin/users', label: 'Personas', icon: Users, adminOnly: true },
      { href: '/admin/teams', label: 'Equipos', icon: UsersRound, adminOnly: true },
      { href: '/admin/mandates', label: 'Sin preguntar', icon: BadgeCheck, adminOnly: true },
      { href: '/admin/gobierno', label: 'Gobierno de la IA', icon: Landmark, adminOnly: true },
      { href: '/admin/security', label: 'Seguridad', icon: ShieldCheck, adminOnly: true },
      { href: '/admin/acceso', label: 'Acceso de la empresa', icon: Building2, adminOnly: true },
    ],
  },
  {
    id: 'audit',
    label: 'Qué hizo Cortex · auditoría',
    icon: History,
    items: [
      { href: '/actividad', label: 'Lo que hizo Cortex', icon: History },
      { href: '/admin/audit', label: 'Auditoría', icon: ScrollText, adminOnly: true },
    ],
  },
  {
    id: 'plan',
    label: 'Plan y consumo',
    icon: Receipt,
    items: [{ href: '/plan', label: 'Plan y consumo', icon: Receipt }],
  },
  {
    id: 'usage',
    label: 'Uso',
    icon: BarChart3,
    items: [{ href: '/admin/usage', label: 'Uso', icon: BarChart3, adminOnly: true }],
  },
  {
    id: 'help',
    label: 'Ayuda',
    icon: LifeBuoy,
    items: [{ href: '/ayuda', label: 'Ayuda', icon: LifeBuoy }],
  },
];

export const ALL_COMPANIES: NavItem = {
  href: '/overview',
  label: 'Todas mis empresas',
  icon: LayoutDashboard,
};

export function accountMenu(opts: {
  admin: boolean;
  founder: boolean;
  modulesOff?: readonly ModuleKey[];
}): AccountGroup[] {
  const off = opts.modulesOff ?? [];
  return ACCOUNT.map((g) => ({
    ...g,
    items: visibleItems(g.items, off).filter((i) => !i.adminOnly || opts.admin),
  })).filter((g) => g.items.length > 0);
}

// ---------------------------------------------------------------------------
// El rail V2, ya resuelto
// ---------------------------------------------------------------------------

export interface DoorDef extends NavItem {
  /** Qué direcciones lo encienden (prefijos en frontera de segmento). */
  match: string[];
}

export interface AreaRow {
  area: AreaDef;
  /** Donde cae el clic: su primera pantalla visible. */
  href: string;
  tabs: NavItem[];
  /** Las pantallas que encienden la fila. */
  match: string[];
}

export interface SidebarV2 {
  /** Hoy, Chat, Aplicaciones, Vistas, Reportes y Cerebro (los que sigan visibles). */
  doors: DoorDef[];
  /** «Mi empresa»: sólo las áreas con alguna pantalla visible. */
  areas: AreaRow[];
  setup: NavItem | null;
  account: AccountGroup[];
  /** «Todas mis empresas», sólo para el fundador. */
  global: NavItem | null;
}

function areaRow(area: AreaDef, admin: boolean, off: readonly ModuleKey[]): AreaRow | null {
  const tabs = visibleItems(area.tabs, off).filter((t) => !t.adminOnly || admin);
  const first = tabs[0];
  if (!first) return null;
  return { area, href: first.href, tabs, match: tabs.map((t) => t.href) };
}

export function buildSidebar(opts: {
  admin: boolean;
  founder: boolean;
  modulesOff?: readonly ModuleKey[];
  setupDone?: boolean;
}): SidebarV2 {
  const off = opts.modulesOff ?? [];
  const reports = areaRow(areaById('reports'), opts.admin, off);
  const doors: DoorDef[] = [
    { ...PILOT, match: HOY_MATCH },
    { ...CHAT, match: ['/chat', '/calls', '/conversations'] },
    { ...APPS, match: ['/apps'] },
    { ...VIEWS, match: ['/views'] },
    ...(reports ? [{ ...tab(reports.href, 'Reportes', FileBarChart), match: reports.match }] : []),
    // Cerebro: el archivo de la empresa es de primera, no una pestaña escondida.
    // Sigue siendo también la pestaña de «Datos»: aquí sólo gana una puerta.
    { ...BRAIN, match: ['/kb'] },
  ];
  return {
    doors: visibleItems(doors, off),
    areas: COMPANY_AREAS.flatMap((id) => areaRow(areaById(id), opts.admin, off) ?? []),
    setup: opts.setupDone ? null : SETUP,
    account: accountMenu(opts),
    global: opts.founder ? ALL_COMPANIES : null,
  };
}

/** Cada ruta que el rail V2 alcanza (puertas, pestañas de áreas, cuenta, tarjeta y global). Sin filtrar por rol. */
export function sidebarDestinations(): string[] {
  const rail = buildSidebar({ admin: true, founder: true });
  const set = new Set<string>([
    ...rail.doors.map((d) => d.href),
    ...rail.doors.flatMap((d) => d.match),
    ...AREAS.flatMap((a) => [...a.tabs, ...(a.also ?? [])].map((t) => t.href)),
    ...rail.account.flatMap((g) => g.items.map((i) => i.href)),
    ...(rail.setup ? [rail.setup.href] : []),
    ...(rail.global ? [rail.global.href] : []),
  ]);
  return [...set];
}

// ---------------------------------------------------------------------------
// Favoritos
// ---------------------------------------------------------------------------

export const FAV_MAX = 5;

export interface Favorite {
  href: string;
  label: string;
}

export interface Shortcut extends Favorite {
  kind: 'app' | 'view';
}

/** La llave de `localStorage`: una por persona y por empresa. */
export function favoritesKey(userKey: string, organizationId: string): string {
  return `cortex:favoritos:${userKey}:${organizationId}`;
}

/**
 * Lo que se muestra mientras la persona no ha fijado nada: quien administra,
 * Cartera y su primera app; el resto, sus apps y vistas. Nada de esto se
 * guarda: en cuanto fija o suelta algo, la lista pasa a ser suya.
 */
export function favoriteDefaults(opts: {
  admin: boolean;
  founder: boolean;
  modulesOff?: readonly ModuleKey[];
  shortcuts?: readonly Shortcut[];
}): Favorite[] {
  const shortcuts = opts.shortcuts ?? [];
  const apps = shortcuts.filter((s) => s.kind === 'app');
  const views = shortcuts.filter((s) => s.kind === 'view');
  const picks: Favorite[] = [];
  if (opts.admin || opts.founder) {
    picks.push({ href: '/payments', label: 'Cartera' });
    picks.push(...apps.slice(0, 1));
    picks.push(...views.slice(0, 1));
  } else {
    picks.push(...apps.slice(0, 2), ...views.slice(0, 1));
  }
  return pruneFavorites(picks, opts.modulesOff ?? []).slice(0, FAV_MAX);
}

/** Quita lo que un módulo apagado esconde y lo repetido. */
export function pruneFavorites(list: readonly Favorite[], off: readonly ModuleKey[]): Favorite[] {
  const seen = new Set<string>();
  return list.filter((f) => {
    if (seen.has(f.href) || !routeVisible(f.href, off)) return false;
    seen.add(f.href);
    return true;
  });
}

/** Lee lo guardado sin confiar en ello. `null` = nunca se ha tocado (usar los de por defecto). */
export function parseFavorites(raw: string | null | undefined): Favorite[] | null {
  if (raw == null) return null;
  try {
    const data = JSON.parse(raw) as unknown;
    if (!Array.isArray(data)) return null;
    const out: Favorite[] = [];
    for (const item of data) {
      if (!item || typeof item !== 'object') continue;
      const { href, label } = item as Record<string, unknown>;
      if (typeof href !== 'string' || !href.startsWith('/') || href.startsWith('//')) continue;
      if (typeof label !== 'string' || label.trim() === '') continue;
      if (out.some((f) => f.href === href)) continue;
      out.push({ href, label: label.trim().slice(0, 60) });
    }
    return out.slice(0, FAV_MAX);
  } catch {
    return null;
  }
}

export function isFavorite(list: readonly Favorite[], href: string): boolean {
  return list.some((f) => f.href === href);
}

/** Fija o suelta. Si ya hay `FAV_MAX`, la más antigua cede su sitio. */
export function toggleFavorite(list: readonly Favorite[], fav: Favorite): Favorite[] {
  if (isFavorite(list, fav.href)) return list.filter((f) => f.href !== fav.href);
  return [...list, fav].slice(-FAV_MAX);
}

const ICON_BY_HREF = new Map<string, NavIcon>();
for (const item of [
  ...AREAS.flatMap((a) => [...a.tabs, ...(a.also ?? [])]),
  ...ACCOUNT.flatMap((g) => g.items),
  PILOT,
  CHAT,
  APPS,
  VIEWS,
]) {
  if (!ICON_BY_HREF.has(item.href)) ICON_BY_HREF.set(item.href, item.icon);
}

/** El icono de un favorito: el de su pantalla, o el de la familia (apps, vistas, tablas). */
export function iconForHref(href: string): NavIcon {
  const exact = ICON_BY_HREF.get(href);
  if (exact) return exact;
  if (href.startsWith('/apps/')) return APPS.icon;
  if (href.startsWith('/views/')) return VIEWS.icon;
  if (href.startsWith('/trackers/')) return TRACKERS.icon;
  const owner = areaFor(href);
  return owner?.tab.icon ?? Star;
}
