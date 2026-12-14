import { describe, expect, it } from 'vitest';
import { composePackage, table } from './compose';

describe('paquete contable', () => {
  const base = { company: 'Nexa SAS', periodLabel: 'diciembre de 2026', today: '2026-12-14' };
  it('arma las secciones en orden con su título', () => {
    const p = composePackage({
      ...base,
      sections: [
        { title: 'Cartera', body: 'Por cobrar: $ 10.000.000' },
        { title: 'Por pagar', body: 'Nada pendiente.' },
      ],
    });
    expect(p.title).toBe('Paquete contable · Nexa SAS · diciembre de 2026');
    expect(p.missing).toEqual([]);
    expect(p.markdown.indexOf('## Cartera')).toBeLessThan(p.markdown.indexOf('## Por pagar'));
    expect(p.markdown).not.toContain('Incompleto');
  });
  it('una sección que no se pudo leer se dice arriba y en su lugar', () => {
    const p = composePackage({
      ...base,
      sections: [
        { title: 'Cartera', body: 'ok' },
        { title: 'Resultados', body: null, error: 'Siigo no respondió' },
      ],
    });
    expect(p.missing).toEqual(['Resultados']);
    expect(p.markdown).toContain('**Incompleto:** no se pudo leer la sección «Resultados»');
    expect(p.markdown).toContain('_No se pudo leer: Siigo no respondió_');
  });
  it('tabla vacía no pinta encabezados sueltos', () => {
    expect(table(['A'], [])).toBe('_Sin datos._');
    expect(table(['A', 'B'], [['1', '2']])).toBe('| A | B |\n| --- | --- |\n| 1 | 2 |');
  });
});
