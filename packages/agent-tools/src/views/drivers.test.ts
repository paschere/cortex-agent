import { describe, expect, it } from 'vitest';
import { getTool } from '../registry';
import { explainChange, groupForChange, totalsByKey } from './drivers';
import './drivers-tools';

/** Intl separa «$» con un espacio duro; aquí se compara con uno normal. */
const sp = (t: string | undefined) => (t ?? '').replace(/\u00a0/g, ' ');

const nov = [
  { key: 'Acme', value: 50_000_000 },
  { key: 'Gamma', value: 20_000_000 },
  { key: 'Delta', value: 29_200_000 },
];
const dic = [
  { key: 'Acme', value: 58_000_000 },
  { key: 'Gamma', value: 18_800_000 },
  { key: 'Beta', value: 3_000_000 },
  { key: 'Delta', value: 31_800_000 },
];

describe('explainChange', () => {
  it('cuenta el cambio y sus causas, en pesos completos', () => {
    const s = explainChange({
      metric: 'Ventas',
      dimension: 'cliente',
      current: dic,
      previous: nov,
      versus: 'frente a noviembre',
    });
    expect(s.delta).toBe(12_400_000);
    expect(s.direction).toBe('up');
    expect(s.tone).toBe('good');
    expect(sp(s.headline)).toBe(
      'Ventas subieron $ 12.400.000 (12,5 %) frente a noviembre, hasta $ 111.600.000.',
    );
    expect(sp(s.sentences[1])).toBe(
      'Lo que más empujó: Acme, $ 8.000.000 más (65 % del cambio), Beta, que no estaba antes, con $ 3.000.000 (24 % del cambio) y Delta, $ 2.600.000 más (21 % del cambio).',
    );
    expect(sp(s.sentences[2])).toBe('En contra: Gamma, $ 1.200.000 menos.');
  });

  it('la cascada cuadra exacto', () => {
    const s = explainChange({ metric: 'Ventas', current: dic, previous: nov, maxDrivers: 1 });
    const first = s.waterfall[0];
    const last = s.waterfall[s.waterfall.length - 1];
    expect(first).toMatchObject({ kind: 'start', value: 99_200_000 });
    expect(last).toMatchObject({ kind: 'end', value: 111_600_000 });
    const deltas = s.waterfall.filter((w) => w.kind === 'delta');
    const reached = deltas.reduce((lvl, w) => {
      expect(w.from).toBeCloseTo(lvl);
      return w.to;
    }, 99_200_000);
    expect(reached).toBeCloseTo(111_600_000);
    expect(deltas.map((d) => d.label)).toContain('Otros');
    expect(sp(s.sentences.join(' '))).toContain('El resto (2 partes más) suma $ 5.600.000.');
  });

  it('nombra la causa única cuando explica casi todo', () => {
    const s = explainChange({
      metric: 'Gastos',
      dimension: 'sede',
      goodWhen: 'down',
      previous: [
        { key: 'Bogotá', value: 10_000_000 },
        { key: 'Cali', value: 5_000_000 },
      ],
      current: [
        { key: 'Bogotá', value: 19_000_000 },
        { key: 'Cali', value: 5_500_000 },
      ],
    });
    expect(s.tone).toBe('bad');
    expect(s.concentrated?.key).toBe('Bogotá');
    expect(sp(s.sentences[1])).toBe(
      'Casi todo el cambio viene de Bogotá, $ 9.000.000 más (95 % del cambio).',
    );
  });

  it('total quieto pero movimiento por dentro', () => {
    const s = explainChange({
      metric: 'Ventas',
      previous: [
        { key: 'A', value: 100 },
        { key: 'B', value: 100 },
      ],
      current: [
        { key: 'A', value: 150 },
        { key: 'B', value: 50 },
      ],
      format: 'number',
    });
    expect(s.direction).toBe('flat');
    expect(sp(s.text)).toBe(
      'Ventas casi no cambiaron: 200. Pero por dentro sí se movió: A, 50 más compensaron a B, 50 menos.',
    );
  });

  it('abrevia sólo desde mil millones y cuenta lo perdido', () => {
    const s = explainChange({
      metric: 'Cartera',
      dimension: 'ciudad',
      previous: [
        { key: 'Medellín', value: 2_000_000_000 },
        { key: 'Pasto', value: 300_000_000 },
      ],
      current: [{ key: 'Medellín', value: 2_100_000_000 }],
    });
    expect(sp(s.headline)).toBe('Cartera bajó $ 200.000.000 (8,7 %), hasta $ 2,1 mil millones.');
    expect(sp(s.sentences[1])).toContain('Pasto, que esta vez no aparece (tenía $ 300.000.000)');
  });

  it('desde cero no inventa porcentaje', () => {
    const s = explainChange({
      metric: 'Pedidos',
      current: [{ key: 'X', value: 5 }],
      previous: [],
      format: 'number',
    });
    expect(s.pct).toBeNull();
    expect(sp(s.headline)).toBe('Pedidos subieron 5, hasta 5.');
  });

  it('misma entrada, misma frase (orden estable)', () => {
    const a = explainChange({ metric: 'V', current: dic, previous: nov });
    const b = explainChange({
      metric: 'V',
      current: [...dic].reverse(),
      previous: [...nov].reverse(),
    });
    expect(a.text).toBe(b.text);
  });
});

describe('ayudantes', () => {
  it('totalsByKey suma llaves repetidas e ignora no-números', () => {
    const m = totalsByKey([
      { key: 'A', value: 1 },
      { key: 'A', value: 2 },
      { key: ' ', value: 4 },
      { key: 'B', value: Number.NaN },
    ]);
    expect(m.get('A')).toBe(3);
    expect(m.get('Sin dato')).toBe(4);
    expect(m.has('B')).toBe(false);
  });
  it('groupForChange arma valores desde filas sueltas', () => {
    const rows = [
      { cliente: 'Acme', total: '1200' },
      { cliente: null, total: 5 },
      { cliente: 'Beta', total: 'x' },
    ];
    expect(
      groupForChange(
        rows,
        (r) => r.cliente,
        (r) => r.total,
      ),
    ).toEqual([
      { key: 'Acme', value: 1200 },
      { key: 'Sin dato', value: 5 },
    ]);
  });
});

describe('views.explain_change', () => {
  it('está registrada y devuelve el texto', async () => {
    const tool = getTool('views.explain_change');
    if (!tool) throw new Error('views.explain_change no está registrada');
    const input = tool.inputSchema.parse({ metric: 'Ventas', current: dic, previous: nov });
    const out = (await tool.handler(input, {} as never)) as { text: string; waterfall: unknown[] };
    expect(sp(out.text)).toContain('Ventas subieron $ 12.400.000');
    expect(out.waterfall.length).toBeGreaterThan(2);
  });
});

describe('cascada escrita', () => {
  it('cada paso trae su cifra escrita, con signo en los cambios', () => {
    const s = explainChange({ metric: 'Ventas', current: dic, previous: nov });
    const [start, first] = s.waterfall;
    expect(sp(start?.display)).toBe('$ 99.200.000');
    expect(sp(first?.display)).toBe('+ $ 8.000.000');
    expect(sp(s.waterfall.find((w) => w.label === 'Gamma')?.display)).toBe('− $ 1.200.000');
    expect(sp(s.waterfall[s.waterfall.length - 1]?.display)).toBe('$ 111.600.000');
  });
});
