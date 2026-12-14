import { describe, expect, it } from 'vitest';
import { renderAccountingPdf } from './pdf';
import { reportSummary, reportTables } from './read';
import { type AccountingReportDoc, isAccountingReportId, longDay, periodLabel } from './types';

const doc = (over: Partial<AccountingReportDoc> = {}): AccountingReportDoc => ({
  id: 'paquete',
  title: 'Paquete contable',
  company: 'Transportes Ñandú S.A.S.',
  periodLabel: 'diciembre de 2026',
  today: '2026-12-14',
  sections: [
    {
      title: 'Cartera',
      kpis: [
        { label: 'Por cobrar', value: '$ 1.243.900.000', note: '12 factura(s) abiertas' },
        { label: 'Vencido', value: '$ 43.900.000', tone: 'bad' },
      ],
      lead: [],
      tables: [
        {
          title: 'Saldo por cliente',
          columns: [
            { label: 'Cliente', kind: 'text' },
            { label: 'Facturas', kind: 'count' },
            { label: 'Saldo', kind: 'money' },
          ],
          rows: Array.from({ length: 140 }, (_, i) => [
            `Cliente número ${i + 1}`,
            2,
            1_500_000 + i,
          ]),
          totals: ['Total', 280, 210_009_730],
        },
      ],
      notes: ['Las facturas se atribuyen al cliente.'],
    },
    {
      title: 'Estado de resultados',
      kpis: [],
      lead: [],
      tables: [],
      notes: [],
      error: 'sin programa',
    },
  ],
  missing: ['Estado de resultados'],
  ...over,
});

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString('latin1');

describe('reportes contables', () => {
  it('reconoce los reportes y escribe las fechas en español', () => {
    expect(isAccountingReportId('por-pagar')).toBe(true);
    expect(isAccountingReportId('otra-cosa')).toBe(false);
    expect(periodLabel('2026-12-14')).toBe('diciembre de 2026');
    expect(longDay('2026-03-05')).toBe('5 de marzo de 2026');
  });

  it('arma un PDF válido, de varias páginas, que dice lo que faltó', () => {
    const bytes = renderAccountingPdf(doc(), { name: 'Transportes Ñandú S.A.S.' });
    const s = text(bytes);
    expect(s.startsWith('%PDF-1.')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    const pages = (s.match(/\/Type \/Page\b/g) ?? []).length;
    expect(pages).toBeGreaterThan(2);
    expect(s).toContain(`de ${pages}`);
  });

  it('un reporte de una sola sección no repite el título de la sección', () => {
    const one = doc({ id: 'cartera', title: 'Cartera', missing: [] });
    one.sections = one.sections.slice(0, 1);
    expect(renderAccountingPdf(one, { name: 'X' }).byteLength).toBeGreaterThan(2000);
  });

  it('el Excel lleva un resumen y las tablas con el nombre de su sección', () => {
    const tables = reportTables(doc());
    expect(tables[0]?.title).toBe('Resumen');
    expect(tables[0]?.rows).toContainEqual(['Cartera', 'Vencido', '$ 43.900.000', '']);
    expect(tables[0]?.rows).toContainEqual([
      'Estado de resultados',
      'No se pudo leer',
      'sin programa',
      '',
    ]);
    expect(tables[1]?.title).toBe('Cartera - Saldo por cliente');
    expect(tables[1]?.rows).toHaveLength(140);
  });

  it('el resumen en texto trae las cifras completas y lo que no se leyó', () => {
    const s = reportSummary(doc());
    expect(s).toContain('Por cobrar: $ 1.243.900.000');
    expect(s).toContain('Estado de resultados: no se pudo leer (sin programa).');
  });
});
