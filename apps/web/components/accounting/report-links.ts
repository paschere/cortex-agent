/**
 * Los reportes contables que se descargan (PDF y Excel). Va aparte y SIN
 * importar `@cortex/agent-tools`: lo usan componentes del navegador, y el barril
 * de ese paquete en un componente de cliente tumba el build de producción.
 * `packages/agent-tools/src/accounting/reports/types.ts` es la fuente; una
 * prueba (`report-links.test.ts`) vigila que no se separen.
 */

export const REPORT_IDS = [
  'paquete',
  'cartera',
  'por-pagar',
  'resultados',
  'por-facturar',
  'revision',
] as const;
export type ReportId = (typeof REPORT_IDS)[number];

export const REPORT_INFO: Record<ReportId, { title: string; blurb: string }> = {
  paquete: {
    title: 'Paquete contable',
    blurb: 'Todo junto: cartera, por pagar, resultados, por facturar y lo que hay que revisar.',
  },
  cartera: {
    title: 'Cartera',
    blurb: 'Lo que te deben: antigüedad, saldo por cliente y cada factura abierta.',
  },
  'por-pagar': {
    title: 'Cuentas por pagar',
    blurb: 'Lo que debes: por proveedor y cada factura pendiente con su vencimiento.',
  },
  resultados: {
    title: 'Estado de resultados',
    blurb: 'Ingresos, costos, gastos y utilidad del año, mes a mes, del programa contable.',
  },
  'por-facturar': {
    title: 'Contratado vs facturado',
    blurb: 'Lo que ya tocaba facturar por contrato o cotización frente a lo facturado.',
  },
  revision: {
    title: 'Revisión contable',
    blurb: 'Lo que el revisor encontró raro y los posibles duplicados sin resolver.',
  },
};

/** La ruta de un reporte, ya con la empresa (`?workspace=`) si se pasa. */
export function reportHref(
  report: ReportId,
  format: 'pdf' | 'xlsx',
  workspaceId?: string | null,
): string {
  const q = new URLSearchParams();
  if (workspaceId) q.set('workspace', workspaceId);
  if (format === 'pdf') q.set('descargar', '1');
  const qs = q.toString();
  return `/api/accounting/reports/${report}/${format}${qs ? `?${qs}` : ''}`;
}

/** Los correos de un campo libre («a@x.co, b@y.co»): válidos, sin repetir, máximo 5. */
export function parseRecipients(raw: string): { emails: string[]; bad: string[] } {
  const parts = raw
    .split(/[\s,;]+/)
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const emails: string[] = [];
  const bad: string[] = [];
  for (const p of parts) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(p)) bad.push(p);
    else if (!emails.includes(p)) emails.push(p);
  }
  return { emails: emails.slice(0, 5), bad };
}
