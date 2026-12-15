import { categoryLabel as labelOf } from '@cortex/agent-tools/src/ledger/forecast-shared';
import {
  PAYROLL_CONFIDENTIAL_LABEL,
  isPayrollCategory,
} from '@cortex/agent-tools/src/ledger/privacy';
import type { MovementRow } from '@cortex/agent-tools/src/ledger/shape';
import type { ForecastResult } from '@cortex/agent-tools/src/ledger/types';

/**
 * Lo que sale de Finanzas en Excel o CSV: los movimientos del libro y la
 * proyección de caja. Sólo arma tablas (sin leer nada): la ruta
 * `/api/finance/export/[kind]/[format]` lee y escribe el archivo.
 *
 * La nómina es confidencial: quien no administra ve un total sin nombres, igual
 * que en la pantalla.
 */

export type Cell = string | number | null;
export interface ExportColumn {
  label: string;
  kind: 'text' | 'money' | 'count' | 'number';
}
export interface ExportTable {
  title: string;
  columns: ExportColumn[];
  rows: Cell[][];
  totals?: Cell[];
}

const KIND_LABEL: Record<string, string> = {
  income: 'Ingreso',
  expense: 'Gasto',
  receivable: 'Por cobrar',
  payable: 'Por pagar',
  transfer: 'Traslado',
};
const STATUS_LABEL: Record<string, string> = {
  expected: 'Esperado',
  settled: 'Liquidado',
  cancelled: 'Cancelado',
};

const num = (v: number | string | null | undefined): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

function categoryLabel(c: string | null): string {
  return c ? labelOf(c) : 'Sin clasificar';
}

export function movementsTable(rows: MovementRow[], opts: { isAdmin: boolean }): ExportTable {
  return {
    title: 'Movimientos',
    columns: [
      { label: 'Fecha', kind: 'text' },
      { label: 'Tipo', kind: 'text' },
      { label: 'Estado', kind: 'text' },
      { label: 'Entra o sale', kind: 'text' },
      { label: 'Contraparte', kind: 'text' },
      { label: 'Descripción', kind: 'text' },
      { label: 'Categoría', kind: 'text' },
      { label: 'Monto', kind: 'money' },
      { label: 'Moneda', kind: 'text' },
      { label: 'Saldo pendiente', kind: 'money' },
      { label: 'Vence', kind: 'text' },
      { label: 'Liquidado', kind: 'text' },
      { label: 'Documento', kind: 'text' },
    ],
    rows: rows.map((r) => {
      const hide = !opts.isAdmin && isPayrollCategory(r.category);
      return [
        r.date,
        KIND_LABEL[r.kind] ?? r.kind,
        STATUS_LABEL[r.status] ?? r.status,
        r.direction === 'in' ? 'Entra' : 'Sale',
        hide ? PAYROLL_CONFIDENTIAL_LABEL : (r.counterparty_name ?? ''),
        hide ? PAYROLL_CONFIDENTIAL_LABEL : r.description,
        categoryLabel(r.category),
        num(r.amount),
        r.currency,
        r.outstanding == null ? null : num(r.outstanding),
        r.due_date ?? '',
        r.settled_at ?? '',
        r.doc_number ?? '',
      ];
    }),
  };
}

export function forecastTables(result: ForecastResult): ExportTable[] {
  const tables: ExportTable[] = [
    {
      title: 'Proyección por semana',
      columns: [
        { label: 'Semana (lunes)', kind: 'text' },
        { label: 'Abre', kind: 'money' },
        { label: 'Entra', kind: 'money' },
        { label: 'Sale', kind: 'money' },
        { label: 'Cierra', kind: 'money' },
      ],
      rows: result.weeks.map((w) => [w.start, w.opening, w.inflows, w.outflows, w.closing]),
    },
    {
      title: 'Detalle',
      columns: [
        { label: 'Semana (lunes)', kind: 'text' },
        { label: 'Fecha esperada', kind: 'text' },
        { label: 'Línea', kind: 'text' },
        { label: 'Entra o sale', kind: 'text' },
        { label: 'Monto', kind: 'money' },
        { label: 'Probabilidad (%)', kind: 'number' },
        { label: 'Monto esperado', kind: 'money' },
        { label: 'Origen', kind: 'text' },
        { label: 'Por qué', kind: 'text' },
      ],
      rows: result.weeks.flatMap((w) =>
        w.items.map((i) => [
          w.start,
          i.expectedDate,
          i.label,
          i.direction === 'in' ? 'Entra' : 'Sale',
          i.amount,
          Math.round(i.probability * 1000) / 10,
          i.expectedAmount,
          i.from === 'recurring'
            ? 'Se repite'
            : i.from === 'scenario'
              ? 'Escenario'
              : i.from === 'estimate'
                ? 'Estimada'
                : 'Libro',
          i.reason,
        ]),
      ),
    },
    {
      title: 'Supuestos',
      columns: [{ label: 'Supuesto', kind: 'text' }],
      rows: result.assumptions.map((a) => [a]),
    },
  ];
  if (result.fx?.length) {
    tables.push({
      title: 'Otras monedas',
      columns: [
        { label: 'Moneda', kind: 'text' },
        { label: `Tasa (${result.currency} por unidad)`, kind: 'number' },
        { label: 'Fuente', kind: 'text' },
        { label: 'Cuentas', kind: 'count' },
        { label: 'Saldo en origen', kind: 'money' },
        { label: `Saldo en ${result.currency}`, kind: 'money' },
      ],
      rows: result.fx.map((f) => [
        f.currency,
        f.rate,
        f.source === 'trm' ? `TRM oficial${f.asOf ? ` (${f.asOf})` : ''}` : 'Fijada por la empresa',
        f.accounts,
        Math.round(f.balanceOriginal),
        f.balanceConverted,
      ]),
    });
  }
  return tables;
}

function csvCell(c: Cell): string {
  if (c === null || c === undefined) return '';
  let s = String(c);
  // Una celda que empieza con = + - @ se lee como fórmula en Excel.
  if (typeof c === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV con BOM (Excel en español lo abre con tildes) y `;` no: coma, como el resto del producto. */
export function tableCsv(table: ExportTable): string {
  const lines = [table.columns.map((c) => csvCell(c.label)).join(',')];
  for (const r of table.rows) lines.push(r.map(csvCell).join(','));
  if (table.totals) lines.push(table.totals.map(csvCell).join(','));
  return `﻿${lines.join('\r\n')}\r\n`;
}
