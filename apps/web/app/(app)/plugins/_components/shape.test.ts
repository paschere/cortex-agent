import { describe, expect, it } from 'vitest';
import { recipePrompt, routinePrompt } from './shape';

const plugin = { slug: 'seo', name: 'SEO' };
const recipe = {
  key: 'auditoria',
  title: 'Revisar mi página',
  description: '',
  params: [
    { key: 'url', label: 'Dirección', required: true },
    { key: 'busqueda', label: 'Búsqueda', required: true },
  ],
};

describe('prompts de la pantalla de plugins', () => {
  it('la receta nombra la herramienta y los datos que se llenaron', () => {
    const p = recipePrompt(plugin, recipe, { url: 'https://x.co', busqueda: ' ' });
    expect(p).toContain('plugins.recipe');
    expect(p).toContain('Dirección: https://x.co');
    expect(p).not.toContain('Búsqueda:');
  });
  it('la rutina pasa por schedule y pide aprobación', () => {
    const p = routinePrompt(
      plugin,
      { key: 'm', title: 'Mensual', when: 'cada mes', cron: '0 7 1 * *', recipe: 'auditoria' },
      recipe,
    );
    expect(p).toContain('cron 0 7 1 * *');
    expect(p).toContain('pregúntame: Dirección, Búsqueda');
    expect(p).toContain('aprobarla');
  });
});
