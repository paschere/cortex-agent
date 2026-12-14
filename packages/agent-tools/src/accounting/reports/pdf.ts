import {
  type Cell,
  type ColumnKind,
  type ReportTable,
  formatCell,
} from '../../apps/automations/report';
import { PdfPage, assemblePdf } from '../../apps/automations/report-files';
import { textWidth, wrapText } from '../../sales/pdf';
import { PDF_ROWS } from './read';
import { type AccountingReportDoc, type ReportSection, longDay } from './types';

/**
 * EL PDF DEL REPORTE CONTABLE. Carta vertical, tinta negra sobre blanco: una
 * franja de tinta con la empresa y el título, los indicadores en fichas grises,
 * y las tablas con los pesos completos alineados a la derecha. Sin fuentes
 * incrustadas (Helvetica), así pesa poco y abre en cualquier lector. Puro.
 */

type Rgb = [number, number, number];
const INK: Rgb = [0.04, 0.04, 0.04];
const MUTED: Rgb = [0.4, 0.4, 0.42];
const FAINT: Rgb = [0.62, 0.62, 0.65];
const FLOOR: Rgb = [0.957, 0.957, 0.961];
const RULE: Rgb = [0.88, 0.88, 0.9];
const BAD: Rgb = [0.7, 0.15, 0.12];
const GOOD: Rgb = [0.08, 0.5, 0.24];
const WHITE: Rgb = [1, 1, 1];

const W = 612;
const H = 792;
const M = 44;
const USABLE = W - M * 2;

export interface AccountingPdfBrand {
  /** Nombre con que la empresa firma sus documentos. */
  name: string;
}

export function renderAccountingPdf(
  doc: AccountingReportDoc,
  brand: AccountingPdfBrand,
): Uint8Array {
  const pages: PdfPage[] = [];
  let page = new PdfPage();
  let y = 0;
  const company = (brand.name || doc.company).slice(0, 80);

  const newPage = (first = false) => {
    page = new PdfPage();
    pages.push(page);
    if (first) {
      page.rect(0, H - 118, W, 118, INK);
      page.text(M, H - 44, company, 9.5, { color: [0.72, 0.72, 0.75] });
      page.text(M, H - 76, doc.title.slice(0, 60), 24, { bold: true, color: WHITE });
      page.text(M, H - 98, `Corte al ${longDay(doc.today)} · cifras completas en pesos`, 9.5, {
        color: [0.72, 0.72, 0.75],
      });
      y = H - 118 - 30;
    } else {
      page.text(M, H - 34, `${doc.title} · ${company}`.slice(0, 110), 8, { color: FAINT });
      page.line(M, H - 42, W - M, RULE);
      y = H - 64;
    }
  };
  const need = (h: number) => {
    if (y - h < M + 26) newPage();
  };
  const paragraph = (text: string, size: number, color: Rgb, gap = 4) => {
    for (const l of wrapText(text, USABLE, size)) {
      need(size + 4);
      page.text(M, y, l, size, { color });
      y -= size + 3.5;
    }
    y -= gap;
  };

  const kpis = (s: ReportSection) => {
    if (!s.kpis.length) return;
    const perRow = Math.min(4, s.kpis.length);
    const gap = 8;
    const w = (USABLE - gap * (perRow - 1)) / perRow;
    const h = 58;
    for (let i = 0; i < s.kpis.length; i += perRow) {
      need(h + 10);
      s.kpis.slice(i, i + perRow).forEach((k, j) => {
        const x = M + j * (w + gap);
        page.rect(x, y - h, w, h, FLOOR);
        page.text(x + 10, y - 16, k.label.slice(0, 40), 7.5, { color: MUTED });
        // La cifra nunca se corta: se achica hasta que quepa.
        let size = 15;
        while (size > 8 && textWidth(k.value, size, true) > w - 20) size -= 0.5;
        page.text(x + 10, y - 36, k.value, size, {
          bold: true,
          color: k.tone === 'bad' ? BAD : k.tone === 'good' ? GOOD : INK,
        });
        if (k.note) page.text(x + 10, y - 49, k.note.slice(0, 46), 7, { color: FAINT });
      });
      y -= h + gap;
    }
    y -= 12;
  };

  const table = (t: ReportTable) => {
    const size = t.columns.length > 7 ? 7 : t.columns.length > 5 ? 8 : 8.5;
    const lineH = size + 3.5;
    const shown = t.rows.slice(0, PDF_ROWS);
    need(60);
    page.text(M, y, t.title, 10.5, { bold: true });
    y -= 21;
    const want = t.columns.map((c, i) =>
      Math.min(
        230,
        Math.max(
          // El encabezado puede partirse en dos renglones, pero nunca una palabra.
          ...c.label.split(' ').map((w) => textWidth(w, size, true)),
          Math.min(textWidth(c.label, size, true), 62),
          ...shown.slice(0, 120).map((r) => textWidth(formatCell(r[i] ?? null, c.kind), size)),
          t.totals ? textWidth(formatCell(t.totals[i] ?? null, c.kind), size, true) : 0,
        ) + 12,
      ),
    );
    const sum = want.reduce((a, b) => a + b, 0);
    // Si sobra ancho, las columnas de texto se lo llevan; si falta, todas ceden.
    const texts = t.columns.filter((c) => c.kind === 'text').length || 1;
    const widths =
      sum > USABLE
        ? want.map((x) => (x * USABLE) / sum)
        : want.map((x, i) => (t.columns[i]?.kind === 'text' ? x + (USABLE - sum) / texts : x));
    const xs: number[] = [];
    widths.reduce((acc, x) => {
      xs.push(acc);
      return acc + x;
    }, M);
    const cellX = (i: number) =>
      t.columns[i]?.kind === 'text'
        ? (xs[i] as number) + 5
        : (xs[i] as number) + (widths[i] as number) - 5;
    const heads = t.columns.map((c, i) =>
      wrapText(c.label, (widths[i] as number) - 8, size, true).slice(0, 2),
    );
    const headLines = Math.max(1, ...heads.map((h) => h.length));
    const header = () => {
      page.rect(M, y - (headLines - 1) * lineH - 5, USABLE, headLines * lineH + 7, FLOOR);
      heads.forEach((lines, i) => {
        // Alineado abajo: un encabezado de un renglón queda junto a sus cifras.
        const off = headLines - lines.length;
        lines.forEach((l, k) =>
          page.text(cellX(i), y - (off + k) * lineH, l, size, {
            bold: true,
            color: MUTED,
            right: t.columns[i]?.kind !== 'text',
          }),
        );
      });
      y -= headLines * lineH + 9;
    };
    header();
    const row = (cells: Cell[], bold = false) => {
      const wrapped = cells.map((c, i) => {
        const kind: ColumnKind = t.columns[i]?.kind ?? 'text';
        const s = typeof c === 'string' && c === '' ? '' : formatCell(c, kind);
        return kind === 'text' || typeof c === 'string'
          ? wrapText(s, (widths[i] as number) - 8, size, bold).slice(0, 5)
          : [s];
      });
      const h = Math.max(1, ...wrapped.map((x) => x.length)) * lineH + 5;
      if (y - h < M + 26) {
        newPage();
        header();
      }
      if (bold) page.line(M, y + lineH - 1, M + USABLE, INK);
      wrapped.forEach((lines, i) => {
        lines.forEach((l, k) =>
          page.text(cellX(i), y - k * lineH, l, size, {
            bold,
            right: t.columns[i]?.kind !== 'text',
          }),
        );
      });
      y -= h;
      if (!bold) page.line(M, y + lineH - 1, M + USABLE, RULE);
    };
    if (!shown.length) {
      page.text(M + 5, y, 'Sin datos.', size, { color: FAINT });
      y -= lineH + 4;
    }
    for (const r of shown) row(r);
    if (t.totals) row(t.totals, true);
    if (t.rows.length > shown.length) {
      y -= 2;
      paragraph(
        `Se muestran ${shown.length} de ${t.rows.length} filas. El Excel las trae todas.`,
        7.5,
        MUTED,
        0,
      );
    }
    y -= 14;
  };

  newPage(true);
  if (doc.missing.length)
    paragraph(
      `Incompleto: no se pudo leer ${doc.missing.map((m) => `«${m}»`).join(', ')}. Revísalo antes de enviarlo.`,
      9.5,
      BAD,
      10,
    );
  const single = doc.sections.length === 1;
  doc.sections.forEach((s, index) => {
    if (!single) {
      if (index > 0) y -= 6;
      need(120);
      page.text(M, y, s.title, 15, { bold: true });
      y -= 9;
      page.line(M, y, W - M, INK);
      y -= 20;
    }
    if (s.error) {
      paragraph(`No se pudo leer esta sección: ${s.error}`, 9.5, BAD, 10);
      return;
    }
    kpis(s);
    for (const l of s.lead) paragraph(l, 9.5, INK, 6);
    for (const t of s.tables) table(t);
    for (const n of s.notes) paragraph(n, 8, MUTED, 2);
    y -= 8;
  });
  need(30);
  paragraph(
    'Generado por Cortex con lo sincronizado del programa contable, el banco y lo registrado en la empresa. Los saldos mandan los del programa contable.',
    7.5,
    FAINT,
  );
  pages.forEach((p, i) => {
    p.text(M, 24, `${company} · ${doc.title} · ${longDay(doc.today)}`.slice(0, 120), 7.5, {
      color: FAINT,
    });
    p.text(W - M, 24, `Página ${i + 1} de ${pages.length}`, 7.5, { color: FAINT, right: true });
  });
  return assemblePdf(
    pages.map((p) => p.ops),
    W,
    H,
    `${doc.title} · ${company}`,
  );
}
