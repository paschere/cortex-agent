import type { PluginManifestInput } from './manifest';

/**
 * LOS PLUGINS QUE TRAE CORTEX. Son manifiestos como cualquier otro: pasan por
 * la misma revisión que uno subido por una empresa (`catalog.test.ts` lo
 * comprueba). Nada de aquí es código hecho para un cliente: son formas de
 * trabajar en un tema con las herramientas de siempre.
 */

const SEO: PluginManifestInput = {
  slug: 'seo',
  name: 'SEO',
  tagline:
    'Que te encuentren en Google: revisa tu página, compárala con la competencia y dice qué arreglar primero.',
  area: 'Crecimiento',
  author: 'Cortex',
  icon: 'Search',
  instructions: `Cuando hablen de posicionamiento, visitas a la página o «salir en Google», trabaja así:
- Mira la página real (web.scrape) antes de opinar: título, descripción, encabezados, textos, enlaces.
- Compara con lo que de verdad sale arriba en Google para esa búsqueda (web.search), en Colombia y en español.
- Prioriza por impacto y esfuerzo: primero lo que se arregla en una tarde.
- Escribe para alguien que no es técnico: «el título de la página no dice qué vendes», no «falta el meta title».
- No prometas posiciones ni tráfico: nadie los puede garantizar.`,
  recipes: [
    {
      key: 'auditoria',
      title: 'Revisar mi página',
      description:
        'Lee la página y dice qué le falta para aparecer en Google, en orden de prioridad.',
      instruction: `Revisa la página {{url}} pensando en quien busca «{{busqueda}}».
1. Léela con web.scrape: título, descripción, encabezados, cuánto texto útil tiene y si dice claramente qué vende y dónde.
2. Busca «{{busqueda}}» con web.search y mira los primeros resultados: qué tienen ellos que esta página no.
3. Entrega una lista de máximo 7 arreglos, del más importante al menos, cada uno con qué cambiar exactamente (el texto sugerido si aplica) y cuánto esfuerzo es.
Cierra con una frase: lo único que harías esta semana.`,
      params: [
        { key: 'url', label: 'Dirección de la página', placeholder: 'https://tuempresa.com' },
        { key: 'busqueda', label: 'Lo que la gente busca', placeholder: 'ferretería en Chapinero' },
      ],
      tools: ['web.scrape', 'web.search'],
    },
    {
      key: 'competencia',
      title: 'Cómo me va contra la competencia',
      description: 'Quién sale primero en tus búsquedas clave y por qué.',
      instruction: `Para estas búsquedas: {{busquedas}}
Busca cada una con web.search (Colombia, español). Para cada búsqueda di quién sale en los primeros 5, si aparece {{dominio}} y en qué puesto aproximado, y qué hacen distinto los de arriba (lo puedes ver con web.scrape en uno o dos). Termina con una tabla corta: búsqueda · quién gana · qué copiar.`,
      params: [
        {
          key: 'busquedas',
          label: 'Búsquedas, separadas por comas',
          placeholder: 'tornillos al por mayor, ferretería Bogotá',
        },
        { key: 'dominio', label: 'Tu dominio', placeholder: 'tuempresa.com' },
      ],
      tools: ['web.search', 'web.scrape'],
    },
    {
      key: 'contenido',
      title: 'Ideas de contenido',
      description:
        'Qué preguntas hace la gente sobre lo que vendes y qué publicar para responderlas.',
      instruction:
        'Sobre «{{tema}}»: busca con web.search qué pregunta la gente y qué está publicado. Propón 8 ideas de contenido (título, la pregunta que responde y por qué traería clientes), en el tono de una empresa colombiana que sabe de lo suyo. No inventes cifras de búsqueda.',
      params: [{ key: 'tema', label: 'Tema o producto', placeholder: 'pintura para exteriores' }],
      tools: ['web.search'],
    },
  ],
  routines: [
    {
      key: 'mensual',
      title: 'Revisión del mes',
      when: 'el primer lunes de cada mes',
      cron: '0 7 1-7 * 1',
      recipe: 'auditoria',
      args: {},
    },
  ],
};

const TENDENCIAS: PluginManifestInput = {
  slug: 'politica_tendencias',
  name: 'Política y tendencias',
  tagline:
    'Lo que se mueve en la política, la regulación y las conversaciones que pueden tocar a tu empresa.',
  area: 'Mercado',
  author: 'Cortex',
  icon: 'Radar',
  instructions: `En temas de política, regulación, noticias o tendencias:
- Separa siempre el hecho (qué pasó, quién, cuándo, con la fuente y su fecha) de la lectura (qué puede significar para la empresa).
- Usa web.news para lo reciente y di la fecha de cada noticia; si no hay fuente, no lo afirmes.
- Sé neutral: no tomes partido político ni califiques a personas. Describe posiciones, no las juzgues.
- Aterriza cada tendencia en la empresa: «esto sube el costo de…», «esto abre una oportunidad en…». Si no la toca, dilo.
- Nunca presentes un rumor como noticia.`,
  recipes: [
    {
      key: 'radar',
      title: 'Radar de la semana',
      description: 'Las 5 noticias de política, economía y regulación que más tocan a tu sector.',
      instruction: `Arma el radar de la semana para una empresa de {{sector}} en Colombia.
1. Usa web.news para los últimos 7 días: política, regulación, economía y lo del sector «{{sector}}».
2. Escoge las 5 que más pueden tocar a la empresa. Para cada una: qué pasó (con fecha y medio), por qué importa aquí en una frase, y si pide hacer algo (vigilar, preparar, actuar).
3. Cierra con «lo que vigilaría la próxima semana».
Neutral y con fuentes.`,
      params: [{ key: 'sector', label: 'Tu sector', placeholder: 'construcción' }],
      tools: ['web.news', 'web.search'],
    },
    {
      key: 'regulacion',
      title: 'Qué cambia con una norma',
      description:
        'Una ley, decreto o reforma explicada para tu empresa: qué cambia, cuándo y qué hacer.',
      instruction:
        'Explica «{{norma}}» para una empresa colombiana: en qué va (aprobada, en trámite, en consulta), desde cuándo aplicaría, qué cambia en la práctica y qué tendría que preparar la empresa. Busca con web.search y web.news; cita las fuentes con fecha. Si hay versiones distintas o todavía está en discusión, dilo claro. Esto no reemplaza a un abogado: dilo al final en una línea.',
      params: [{ key: 'norma', label: 'La norma o el tema', placeholder: 'reforma laboral' }],
      tools: ['web.search', 'web.news'],
    },
    {
      key: 'conversacion',
      title: 'De qué se está hablando',
      description: 'Las conversaciones y tendencias alrededor de un tema, marca o producto.',
      instruction:
        'Busca qué se está diciendo de «{{tema}}» en los últimos días (web.news y web.search). Resume en 3 a 5 tendencias: qué se dice, quién lo mueve, si crece o se apaga, y qué oportunidad o riesgo trae para la empresa. Con fechas y fuentes.',
      params: [{ key: 'tema', label: 'Tema, marca o producto', placeholder: 'tu marca' }],
      tools: ['web.news', 'web.search'],
    },
  ],
  routines: [
    {
      key: 'lunes',
      title: 'Radar de los lunes',
      when: 'cada lunes a las 7:00',
      cron: '0 7 * * 1',
      recipe: 'radar',
      args: {},
    },
  ],
};

const LICITACIONES: PluginManifestInput = {
  slug: 'licitaciones',
  name: 'Licitaciones públicas',
  tagline:
    'Encuentra procesos de contratación pública que le sirven a tu empresa y prepara lo que piden.',
  area: 'Crecimiento',
  author: 'Cortex',
  icon: 'Landmark',
  instructions: `Con licitaciones y contratación pública en Colombia:
- Busca procesos abiertos en fuentes públicas (SECOP y portales de las entidades) con web.search y web.scrape.
- De cada proceso di entidad, objeto, valor, fecha de cierre y el enlace. Si no ves la fecha de cierre, dilo.
- Al revisar requisitos, compáralos con lo que la empresa ya tiene en Brain Knowledge (kb.search) y marca lo que falta.
- Cortex no presenta ofertas ni firma nada: prepara y avisa.`,
  recipes: [
    {
      key: 'buscar',
      title: 'Buscar procesos abiertos',
      description: 'Procesos de contratación pública abiertos para lo que vende tu empresa.',
      instruction:
        'Busca procesos de contratación pública abiertos en Colombia para «{{objeto}}». Zona, si se indica: {{lugar}}. Usa web.search (incluye SECOP) y web.scrape para abrir los más prometedores. Entrega hasta 8, con entidad, objeto, valor, fecha de cierre y enlace, ordenados por fecha de cierre. Marca los que cierran en menos de 7 días.',
      params: [
        { key: 'objeto', label: 'Qué vendes', placeholder: 'mantenimiento de vías' },
        {
          key: 'lugar',
          label: 'Ciudad o región (opcional)',
          required: false,
          placeholder: 'Antioquia',
        },
      ],
      tools: ['web.search', 'web.scrape'],
    },
    {
      key: 'requisitos',
      title: 'Qué nos falta para presentarnos',
      description: 'Lee los requisitos de un proceso y los cruza con los documentos de la empresa.',
      instruction:
        'Abre el proceso {{enlace}} con web.scrape y lista sus requisitos habilitantes (jurídicos, financieros, técnicos, experiencia). Para cada uno busca en Brain Knowledge (kb.search) si la empresa ya tiene el soporte. Entrega una tabla: requisito · lo tenemos (sí / no / no sé) · dónde está · qué falta. Cierra con la fecha límite y los 3 pendientes más urgentes.',
      params: [
        { key: 'enlace', label: 'Enlace del proceso', placeholder: 'https://www.secop.gov.co/…' },
      ],
      tools: ['web.scrape', 'kb.search'],
    },
  ],
  routines: [
    {
      key: 'diaria',
      title: 'Procesos nuevos cada mañana',
      when: 'de lunes a viernes a las 7:00',
      cron: '0 7 * * 1-5',
      recipe: 'buscar',
      args: {},
    },
  ],
};

export const PLUGIN_CATALOG: readonly PluginManifestInput[] = [SEO, TENDENCIAS, LICITACIONES];

export function catalogPlugin(slug: string): PluginManifestInput | undefined {
  return PLUGIN_CATALOG.find((p) => p.slug === slug);
}
