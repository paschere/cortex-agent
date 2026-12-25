import { describe, expect, it } from 'vitest';
import { PLUGIN_CATALOG } from '../plugins/catalog';
import { WORKFLOW_TEMPLATES } from '../trackers/flow-templates';
import { MODULE_PRESETS } from './presets';
import { STARTER_KITS, guessPreset, starterKit } from './starter-kit';

const state = (on: string[], all: string[]) =>
  all.map((key) => ({ key, enabled: on.includes(key), isDefault: false }));

describe('kit de arranque', () => {
  it('cada tipo de empresa tiene 2–3 plantillas y 1–2 plugins que existen', () => {
    const templates = new Set(WORKFLOW_TEMPLATES.map((t) => t.id));
    const plugins = new Set(PLUGIN_CATALOG.map((p) => p.slug));
    for (const p of MODULE_PRESETS) {
      const kit = STARTER_KITS[p.key];
      expect(kit.templates.length).toBeGreaterThanOrEqual(2);
      expect(kit.templates.length).toBeLessThanOrEqual(3);
      expect(kit.plugins.length).toBeGreaterThanOrEqual(1);
      expect(kit.plugins.length).toBeLessThanOrEqual(2);
      for (const t of kit.templates) expect(templates.has(t.id)).toBe(true);
      for (const x of kit.plugins) expect(plugins.has(x.id)).toBe(true);
      expect(starterKit(p.key).preset).toBe(p.key);
    }
  });

  it('adivina el tipo por los módulos que dejó prendidos el preset', () => {
    const all = [...new Set(MODULE_PRESETS.flatMap((p) => [...p.on, ...p.off]))];
    for (const p of MODULE_PRESETS) expect(guessPreset(state(p.on, all))).toBe(p.key);
  });

  it('no sugiere si nadie eligió o si nada se parece', () => {
    expect(guessPreset([{ key: 'finance', enabled: true, isDefault: true }])).toBeNull();
    expect(guessPreset(state([], ['finance', 'fleet']))).toBeNull();
  });
});
