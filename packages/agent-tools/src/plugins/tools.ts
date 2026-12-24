import { ValidationError } from '@cortex/core';
import { z } from 'zod';
import { registerTool } from '../index';
import { renderRecipe } from './manifest';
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
