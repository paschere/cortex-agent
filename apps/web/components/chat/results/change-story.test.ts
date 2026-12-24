import { describe, expect, it } from 'vitest';
import { storyOf } from './ChangeStory';
import { resolveView } from './registry';

const result = {
  text: 'Ventas subieron…',
  headline: 'Ventas subieron $ 12.400.000 (12,5 %), hasta $ 111.600.000.',
  sentences: [
    'Ventas subieron $ 12.400.000 (12,5 %), hasta $ 111.600.000.',
    'Lo que más empujó: Acme.',
  ],
  direction: 'up',
  tone: 'good',
  goodWhen: 'up',
  metric: 'Ventas',
  versus: null,
  waterfall: [
    { label: 'Antes', kind: 'start', value: 1, from: 0, to: 1, display: '$ 1' },
    { label: 'Acme', kind: 'delta', value: 2, from: 1, to: 3, display: '+ $ 2' },
    { label: 'roto', kind: 'nada', value: 2, from: 1, to: 3, display: 'x' },
    { label: 'Ahora', kind: 'end', value: 3, from: 0, to: 3, display: '$ 3' },
  ],
};

describe('ChangeStory', () => {
  it('lee el resultado y descarta pasos rotos', () => {
    const s = storyOf(result);
    expect(s?.waterfall.map((w) => w.label)).toEqual(['Antes', 'Acme', 'Ahora']);
    expect(s?.tone).toBe('good');
  });
  it('sin titular no hay tarjeta', () => {
    expect(storyOf({ waterfall: [] })).toBeNull();
    expect(storyOf(null)).toBeNull();
  });
  it('el registro le da vista propia a views.explain_change', () => {
    expect(resolveView('views.explain_change', result).as).toBe('rich');
    expect(resolveView('views.explain_change', { nada: 1 }).as).not.toBe('rich');
  });
});
