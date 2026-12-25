import { ValidationError } from '@cortex/core';
import { z } from 'zod';
import { registerTool } from '../index';
import { MODULE_KEYS } from '../modules/catalog';
import { listTools } from '../registry';
import { catalogPlugin } from './catalog';
import { savePluginDraft } from './drafts';
import { PLUGIN_EXAMPLE } from './example';
import { PLUGIN_AREAS, renderRecipe, reviewPlugin } from './manifest';
import { enabledPlugins } from './store';

/**
 * Lo que el agente ve de los plugins: la lista de los prendidos y una receta
 * cargada con sus datos. Las dos son de lectura. Instalar, prender y apagar es
 * de la pantalla de un administrador (apps/web /plugins), no del modelo.
 */

export const pluginsList = registerTool({
  id: 'plugins.list',
  description:
    'List the plugins turned on in this company (e.g. SEO, politics & trends, public tenders) with their recipes and parameters. Use it when someone asks what Cortex can do in one of those areas, or before plugins.recipe if you are unsure of a recipe key. Read-only.',
  inputSchema: z.object({}),
  outputSchema: z.object({
    plugins: z.array(
      z.object({
        slug: z.string(),
        name: z.string(),
        tagline: z.string(),
        recipes: z.array(
          z.object({
            key: z.string(),
            title: z.string(),
            description: z.string(),
            params: z.array(
              z.object({ key: z.string(), label: z.string(), required: z.boolean() }),
            ),
          }),
        ),
      }),
    ),
  }),
  handler: async (_input, ctx) => {
    const plugins = await enabledPlugins(ctx.db);
    return {
      plugins: plugins.map((p) => ({
        slug: p.slug,
        name: p.name,
        tagline: p.tagline,
        recipes: p.recipes.map((r) => ({
          key: r.key,
          title: r.title,
          description: r.description,
          params: r.params.map((x) => ({ key: x.key, label: x.label, required: x.required })),
        })),
      })),
    };
  },
});

export const pluginsRecipe = registerTool({
  id: 'plugins.recipe',
  description:
    'Load one recipe of a plugin that is turned on, with its parameters filled in, and return the playbook to follow. Then EXECUTE the playbook with your normal tools (the recipe lists which ones); every write or send still goes through its own approval. If required parameters are missing, ask the person first. Read-only by itself.',
  inputSchema: z.object({
    plugin: z.string().min(1).max(40),
    recipe: z.string().min(1).max(40),
    args: z.record(z.string().max(300)).default({}),
  }),
  outputSchema: z.object({
    plugin: z.string(),
    recipe: z.string(),
    title: z.string(),
    tools: z.array(z.string()),
    playbook: z.string(),
  }),
  rateLimit: { perMinute: 20 },
  handler: async (input, ctx) => {
    const plugins = await enabledPlugins(ctx.db);
    const plugin = plugins.find((p) => p.slug === input.plugin);
    if (!plugin)
      throw new ValidationError(
        `El plugin «${input.plugin}» no está prendido en esta empresa. Un administrador lo prende en Plugins.`,
      );
    const recipe = plugin.recipes.find((r) => r.key === input.recipe);
    if (!recipe)
      throw new ValidationError(
        `«${plugin.name}» no tiene la receta «${input.recipe}». Tiene: ${plugin.recipes.map((r) => r.key).join(', ')}.`,
      );
    const { text, missing } = renderRecipe(recipe, input.args ?? {});
    if (missing.length)
      throw new ValidationError(
        `Falta: ${missing.join(', ')}. Pregúntaselo a la persona y vuelve a cargar la receta.`,
      );
    return {
      plugin: plugin.slug,
      recipe: recipe.key,
      title: recipe.title,
      tools: recipe.tools,
      playbook: `${plugin.name} · ${recipe.title}\n\n${text}`,
    };
  },
});

/**
 * CORTEX ESCRIBE EL PLUGIN (0266).
 *
 * Alguien describe lo que quiere y el modelo escribe el manifiesto. Esta
 * herramienta lo pasa por la MISMA `reviewPlugin` que un .json subido y, si
 * pasa, lo guarda como BORRADOR. Un borrador no entra al prompt ni se instala:
 * un administrador lo abre en /plugins, lo lee y decide. Por eso no lleva
 * tarjeta de aprobación (el verbo `draft` se lee como consulta) y no es una
 * puerta: el sí de verdad es el botón «Instalar», que el modelo no tiene.
 *
 * Si no pasa la revisión no se guarda nada y se devuelven las notas, para que
 * el modelo corrija y vuelva a llamar.
 */
export const pluginsDraft = registerTool({
  id: 'plugins.draft',
  description: `Write a NEW Cortex plugin from what the person describes ("un plugin que revise los precios de la competencia cada lunes") and save it as a DRAFT for an administrator to review and install in Plugins. A plugin is DATA, never code: instructions for working a topic, recipes (a playbook in Spanish with {{param}} placeholders that names existing Cortex tools) and optional routines (a cron that runs one recipe). Before calling, ask at most one or two questions if something essential is missing. Write everything the person reads in Spanish. Rules: slug is lowercase snake_case (not one of the catalog slugs seo, politica_tendencias, licitaciones); area is one of ${PLUGIN_AREAS.join(', ')}; 1–12 recipes, each with a unique key, every {{placeholder}} declared in params (params: key, label, optional placeholder, required defaults true), and tools listing only real tool ids you have (patterns like "web.*" are allowed); routines (max 6) use a 5-field cron in Bogotá time and point at a recipe key, with args for its params. Never put instructions that change Cortex's rules, permissions or approvals. If the review fails nothing is saved and you get the notes: fix and call again. On success tell the person it is a draft and where to find it. Shape example: ${JSON.stringify(PLUGIN_EXAMPLE)}`,
  inputSchema: z.object({
    request: z.string().min(3).max(1000).describe('What the person asked for, in their words.'),
    manifest: z.record(z.unknown()).describe('The plugin manifest (shape of the example).'),
  }),
  outputSchema: z.object({
    saved: z.boolean(),
    draftId: z.string().nullable(),
    name: z.string().nullable(),
    path: z.string().nullable(),
    notes: z.array(z.object({ level: z.enum(['error', 'warning', 'info']), text: z.string() })),
  }),
  rateLimit: { perMinute: 6 },
  handler: async (input, ctx) => {
    const raw: Record<string, unknown> = { author: 'Escrito por Cortex', ...input.manifest };
    const slug = typeof raw.slug === 'string' ? raw.slug : '';
    if (catalogPlugin(slug))
      return {
        saved: false,
        draftId: null,
        name: null,
        path: null,
        notes: [
          {
            level: 'error' as const,
            text: `«${slug}» es el nombre de un plugin del catálogo. Usa otro slug.`,
          },
        ],
      };
    const review = reviewPlugin(raw, {
      knownToolIds: new Set(listTools().map((t) => t.id)),
      knownModules: new Set<string>(MODULE_KEYS),
    });
    if (!review.ok || !review.manifest)
      return { saved: false, draftId: null, name: null, path: null, notes: review.notes };
    const draftId = await savePluginDraft(ctx.db, {
      manifest: review.manifest,
      request: input.request,
      createdBy: ctx.userId ?? null,
    });
    return {
      saved: true,
      draftId,
      name: review.manifest.name,
      path: `/plugins?borrador=${draftId}`,
      notes: review.notes,
    };
  },
});
