import { describe, expect, it } from 'vitest';
import { parseSeedFile, shiftValue, zoneMinutes } from './sandbox';

const BASE = Date.parse('2026-12-10T10:35:00-05:00');
const z = zoneMinutes('-05:00');

describe('datos de prueba: correr las fechas hasta hoy', () => {
  it('mueve instantes, fechas y horas la misma cantidad', () => {
    const delta = 6 * 86_400_000 + 4 * 3_600_000; // seis días y cuatro horas después
    expect(shiftValue('2026-12-10T09:58:00-05:00', delta, BASE, z)).toBe(
      '2026-12-16T13:58:00-05:00',
    );
    expect(shiftValue('2026-12-10T14:58:00.000Z', delta, BASE, z)).toBe('2026-12-16T18:58:00.000Z');
    expect(shiftValue('2026-12-09', delta, BASE, z)).toBe('2026-12-15');
    expect(shiftValue('09:58', delta, BASE, z)).toBe('13:58');
    expect(
      shiftValue(
        {
          fecha: '2026-12-10',
          hora: '06:52',
          kilos: 8420,
          guia: '045-55501234',
          n: ['2026-12-10'],
        },
        delta,
        BASE,
        z,
      ),
    ).toEqual({
      fecha: '2026-12-16',
      hora: '10:52',
      kilos: 8420,
      guia: '045-55501234',
      n: ['2026-12-16'],
    });
  });

  it('no toca texto que sólo se parece a una fecha', () => {
    expect(shiftValue('MF-0412', 3_600_000, BASE, z)).toBe('MF-0412');
    expect(shiftValue('25:99', 3_600_000, BASE, z)).toBe('25:99');
  });

  it('un archivo dañado no rompe nada', () => {
    expect(parseSeedFile('{no')).toBeNull();
    expect(parseSeedFile('[]')).toBeNull();
    expect(parseSeedFile('{"tablas":{}}')).toEqual({ tablas: {} });
  });
});
