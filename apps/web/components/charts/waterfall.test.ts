import { describe, expect, it } from 'vitest';
import { waterfallDomain } from './WaterfallChart';

const step = (kind: 'start' | 'delta' | 'end', from: number, to: number) => ({
  label: kind,
  kind,
  value: kind === 'delta' ? to - from : to,
  from,
  to,
  display: '',
});

describe('waterfallDomain', () => {
  it('se acerca cuando desde cero los cambios quedarían aplastados', () => {
    const d = waterfallDomain([
      step('start', 0, 99_200_000),
      step('delta', 99_200_000, 107_200_000),
      step('delta', 107_200_000, 106_000_000),
      step('end', 0, 111_600_000),
    ]);
    expect(d.truncated).toBe(true);
    expect(d.lo).toBeGreaterThan(0);
    expect(d.lo).toBeLessThan(99_200_000);
    expect(d.hi).toBeGreaterThan(111_600_000);
  });

  it('arranca en cero cuando los cambios ya se ven', () => {
    const d = waterfallDomain([
      step('start', 0, 100),
      step('delta', 100, 300),
      step('end', 0, 300),
    ]);
    expect(d).toMatchObject({ lo: 0, truncated: false });
  });

  it('incluye los negativos', () => {
    const d = waterfallDomain([step('start', 0, 50), step('delta', 50, -40), step('end', 0, -40)]);
    expect(d.lo).toBeLessThanOrEqual(-40);
    expect(d.truncated).toBe(false);
  });

  it('nunca devuelve un tramo vacío', () => {
    const d = waterfallDomain([step('start', 0, 0), step('end', 0, 0)]);
    expect(d.hi).toBeGreaterThan(d.lo);
  });
});
