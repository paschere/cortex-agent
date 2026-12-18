import { describe, expect, it } from 'vitest';
import { describeFormulaRehearsal, rehearseFields } from './rehearse-formula';
import type { TrackerField } from './schema';

const base = [
  { key: 'kilos', label: 'Kilos', type: 'number' },
  { key: 'tarifa', label: 'Tarifa', type: 'number' },
  { key: 'total', label: 'Total', type: 'money', formula: '[kilos] * [tarifa]' },
] as TrackerField[];
const rows: Array<{ label: string; values: Record<string, string | number> }> = [
  { label: 'G-1', values: { kilos: 100, tarifa: 2 } },
  { label: 'G-2', values: { kilos: 50, tarifa: 2 } },
  { label: 'G-3', values: { kilos: 10 } },
];
const opts = { today: '2026-12-17', now: '10:00' };

describe('rehearseFields', () => {
  it('counts the rows a changed formula moves and the new total', () => {
    const next = base.map((f) =>
      f.key === 'total'
        ? { ...f, formula: 'si([kilos] > 60; [kilos] * [tarifa] * 1,1; [kilos] * [tarifa])' }
        : f,
    );
    const r = rehearseFields(base, next, rows, opts);
    expect(r.changes).toHaveLength(1);
    expect(r.changes[0]).toMatchObject({ changed: 1, sum: { from: 300, to: 320 } });
    expect(describeFormulaRehearsal(r, 'Guías')).toContain('cambia en 1 de 3 filas');
  });

  it('ignores formulas that did not change', () => {
    expect(rehearseFields(base, base, rows, opts).changes).toHaveLength(0);
  });
});
