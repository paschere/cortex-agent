import { ACCOUNTING_REPORTS, ACCOUNTING_REPORT_INFO } from '@cortex/agent-tools';
import { describe, expect, it } from 'vitest';
import { REPORT_IDS, REPORT_INFO, parseRecipients, reportHref } from './report-links';

describe('reportes contables: la copia del navegador', () => {
  it('trae los mismos reportes y textos que el paquete', () => {
    expect([...REPORT_IDS]).toEqual([...ACCOUNTING_REPORTS]);
    expect(REPORT_INFO).toEqual(ACCOUNTING_REPORT_INFO);
  });

  it('arma la ruta con la empresa y baja el PDF como archivo', () => {
    expect(reportHref('cartera', 'pdf', 'org1')).toBe(
      '/api/accounting/reports/cartera/pdf?workspace=org1&descargar=1',
    );
    expect(reportHref('por-pagar', 'xlsx')).toBe('/api/accounting/reports/por-pagar/xlsx');
  });

  it('separa correos válidos de los que no lo son, sin repetir', () => {
    expect(parseRecipients('Ana@x.co, ana@x.co; malo  b@y.com')).toEqual({
      emails: ['ana@x.co', 'b@y.com'],
      bad: ['malo'],
    });
    expect(parseRecipients('a@a.co b@a.co c@a.co d@a.co e@a.co f@a.co').emails).toHaveLength(5);
  });
});
