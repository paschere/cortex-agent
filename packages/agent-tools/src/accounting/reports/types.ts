import type { ReportTable } from '../../apps/automations/report';

/**
 * LOS REPORTES CONTABLES: los mismos datos de las pantallas (cartera, por
 * pagar, resultados, por facturar, revisión) como un DOCUMENTO que se descarga
 * en PDF o Excel y se le manda al contador. Un reporte es una lista de
 * secciones; el «paquete» son todas juntas. Cada sección puede fallar sola y el
 * documento lo dice en vez de salir incompleto en silencio.
 */

export const ACCOUNTING_REPORTS = [
  'paquete',
  'cartera',
  'por-pagar',
  'resultados',
  'por-facturar',
  'revision',
] as const;
export type AccountingReportId = (typeof ACCOUNTING_REPORTS)[number];

export function isAccountingReportId(v: string): v is AccountingReportId {
  return (ACCOUNTING_REPORTS as readonly string[]).includes(v);
}

export const ACCOUNTING_REPORT_INFO: Record<AccountingReportId, { title: string; blurb: string }> =
  {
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

export interface ReportKpi {
  label: string;
  /** Ya escrito como se lee («$ 43.900.000», «12», «38 días»). */
  value: string;
  note?: string;
  tone?: 'bad' | 'good';
}

export interface ReportSection {
  title: string;
  kpis: ReportKpi[];
  /** Frases que se leen antes de las tablas. */
  lead: string[];
  tables: ReportTable[];
  notes: string[];
  /** No se pudo leer: por qué, en una frase. Las demás secciones siguen. */
  error?: string | null;
}

export interface AccountingReportDoc {
  id: AccountingReportId;
  title: string;
  company: string;
  /** «diciembre de 2026». */
  periodLabel: string;
  /** AAAA-MM-DD del corte. */
  today: string;
  sections: ReportSection[];
  /** Títulos de las secciones que no se pudieron leer. */
  missing: string[];
}

const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** «diciembre de 2026» de un AAAA-MM(-DD). */
export function periodLabel(iso: string): string {
  const [y, m] = iso.split('-').map(Number) as [number, number];
  return `${MONTHS[m - 1] ?? ''} de ${y}`;
}

/** «14 de diciembre de 2026». */
export function longDay(iso: string): string {
  const d = Number(iso.slice(8, 10));
  return `${d} de ${periodLabel(iso)}`;
}

/** «ene 2026» de un AAAA-MM. */
export function shortMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return `${(MONTHS[m - 1] ?? '').slice(0, 3)} ${y}`;
}
