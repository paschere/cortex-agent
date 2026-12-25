/** Lo que la pantalla de Plugins recibe del servidor: datos planos, sin el barril. */

export interface PluginParamView {
  key: string;
  label: string;
  required: boolean;
  placeholder?: string;
}

export interface PluginRecipeView {
  key: string;
  title: string;
  description: string;
  params: PluginParamView[];
}

export interface PluginRoutineView {
  key: string;
  title: string;
  when: string;
  cron: string;
  recipe: string;
}

export interface PluginView {
  slug: string;
  name: string;
  tagline: string;
  area: string;
  author: string;
  version: string;
  source: 'catalog' | 'upload';
  installed: boolean;
  enabled: boolean;
  internet: boolean;
  recipes: PluginRecipeView[];
  routines: PluginRoutineView[];
}

/** Lo que se le pide al chat para correr una receta (carga plugins.recipe y la sigue). */
export function recipePrompt(
  plugin: Pick<PluginView, 'slug' | 'name'>,
  recipe: PluginRecipeView,
  args: Record<string, string>,
): string {
  const filled = recipe.params
    .map((p) => (args[p.key]?.trim() ? `${p.label}: ${args[p.key]?.trim()}` : null))
    .filter(Boolean)
    .join('; ');
  return `Usa la receta «${recipe.title}» del plugin ${plugin.name} (plugins.recipe, plugin «${plugin.slug}», receta «${recipe.key}»)${filled ? ` con estos datos — ${filled}` : ''}. Si falta algo, pregúntamelo.`;
}

/** Lo que se le pide al chat para programar una rutina: pasa por schedule.create y su aprobación. */
export function routinePrompt(
  plugin: Pick<PluginView, 'slug' | 'name'>,
  routine: PluginRoutineView,
  recipe: PluginRecipeView | undefined,
): string {
  const needs = recipe?.params.filter((p) => p.required).map((p) => p.label) ?? [];
  return `Programa la rutina «${routine.title}» del plugin ${plugin.name}: ${routine.when} (cron ${routine.cron}, hora de Bogotá). Cada vez, que cargue plugins.recipe con plugin «${plugin.slug}» y receta «${routine.recipe}» y la siga.${needs.length ? ` Antes pregúntame: ${needs.join(', ')}.` : ''} Muéstrame la rutina para aprobarla.`;
}

/** Un plugin que escribió Cortex y espera a que un administrador lo lea. */
export interface PluginDraftView {
  id: string;
  name: string;
  request: string | null;
  createdAt: string;
  /** El manifiesto, listo para el editor. */
  json: string;
}

/** Lo que se le pide al chat para que escriba un plugin (termina en plugins.draft). */
export function draftPrompt(description: string): string {
  return `Escríbeme un plugin de Cortex: ${description.trim()}. Si te falta algo esencial, pregúntame antes (máximo dos preguntas). Después guárdalo como borrador con plugins.draft y dime dónde revisarlo.`;
}
