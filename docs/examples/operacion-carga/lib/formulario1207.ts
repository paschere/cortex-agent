import type { Vuelo } from './datos';
import type { FilaCruce } from './documental';
import { num } from './formato';

/**
 * FORMATO 1207 DE LA DIAN — INFORME DE DESCARGUE E INCONSISTENCIAS, CON EL ORDEN DE SU PANTALLA.
 *
 * La DIAN no publica una plantilla: el 1207 se diligencia en sus servicios informáticos
 * (Descargue de mercancías → Descargue de mercancía) y se presenta allí (art. 151 del Decreto 1165
 * de 2019). Este documento sigue la pantalla tal como la describe la guía oficial de la DIAN
 * («Diligenciar y enviar el informe de descargue e inconsistencias – Formato 1207»): mismas
 * secciones, mismo orden y mismos nombres, para pasarlo campo por campo. Cortex no envía nada.
 *
 * El transportador informa los documentos directos y las máster de nivel 1; las guías hijas las
 * informa el agente de carga en su propio 1207.
 */

export interface Documento1207 {
  /** No. documento de transporte. */
  documento: string;
  tipo: string;
  /** Bultos descargados. */
  bultos: number | null;
  /** Peso bruto descargado (kg). */
  peso: number | null;
  /** Para revisar, no se escribe en la pantalla: lo que dice el manifiesto y la diferencia. */
  bultosMan: number | null;
  pesoMan: number | null;
  inconsistencia: string;
  sinConfirmar: boolean;
}

export interface Formulario1207 {
  vuelo: string;
  aerolinea: string;
  /** Manifiesto de carga. */
  manifiesto: string;
  /** Fecha inicio descargue (AAAA-MM-DD HH:MM). */
  inicio: string;
  /** Fecha fin descargue. */
  fin: string;
  documentos: Documento1207[];
  /** Guías hijas que van dentro de su máster (el detalle lo informa el agente de carga). */
  hijas: number;
}

const cuando = (f: string, h: string) => (f ? `${f.slice(0, 10)}${h ? ` ${(h || '').slice(0, 5)}` : ''}` : '');
const esHija = (tipo: string) => /hij|hawb/i.test(tipo);
const normDoc = (s: string) => s.replace(/[^0-9a-z]/gi, '').toUpperCase();
const pzs = (n: number) => `${num(n)} ${n === 1 ? 'bulto' : 'bultos'}`;

function inconsistenciaDe(f: FilaCruce): string {
  const rec = f.piezasRec;
  const man = f.piezasMan;
  if (f.g && f.g.kilosRec === 0 && !f.g.piezasRec) return `Faltante: ${man ? pzs(man) : 'toda la guía'}`;
  if (rec !== null && man !== null && rec !== man) return rec < man ? `Faltante: ${pzs(man - rec)}` : `Sobrante: ${pzs(rec - man)}`;
  if (f.aduana === 'Peso' && f.kilosRec !== null && f.kilosMan !== null) {
    const d = f.kilosRec - f.kilosMan;
    return `${d > 0 ? 'Exceso' : 'Defecto'} de peso: ${num(Math.abs(d), 1)} kg`;
  }
  return '';
}

/** Arma el informe con lo que la app sabe. `inicio` es «AAAA-MM-DD HH:MM» si se conoce. */
export function formulario1207(v: Vuelo, filas: FilaCruce[], inicio = ''): Formulario1207 {
  const guias = filas.filter((f) => f.g);
  // Una hija con su máster se informa dentro de esa máster; sin máster conocida, va como documento propio.
  const conMadre = (f: FilaCruce) => esHija(f.g?.tipo ?? '') && !!f.g?.madre.trim();
  const propias = guias.filter((f) => !conMadre(f));
  const yaEstan = new Set(propias.map((f) => normDoc(f.guia)));
  const masters = new Map<string, FilaCruce[]>();
  for (const f of guias.filter(conMadre)) {
    const m = (f.g?.madre ?? '').trim();
    if (yaEstan.has(normDoc(m))) continue;
    masters.set(m, [...(masters.get(m) ?? []), f]);
  }
  const suma = (xs: FilaCruce[], k: (f: FilaCruce) => number | null) => (xs.some((f) => k(f) === null) ? null : xs.reduce((a, f) => a + (k(f) ?? 0), 0));
  const deMaster = [...masters].map(([m, hijas]): Documento1207 => {
    const bultos = suma(hijas, (f) => f.piezasRec);
    const peso = suma(hijas, (f) => f.kilosRec);
    const bultosMan = suma(hijas, (f) => f.piezasMan);
    const pesoMan = suma(hijas, (f) => f.kilosMan);
    const malas = hijas.map(inconsistenciaDe).filter(Boolean);
    return { documento: m, tipo: 'Máster', bultos, peso, bultosMan, pesoMan, inconsistencia: malas.length ? `${malas.length} ${malas.length === 1 ? 'hija' : 'hijas'} con novedad: ${malas.join('; ')}` : '', sinConfirmar: bultos === null && peso === null };
  });
  return {
    vuelo: v.numero,
    aerolinea: v.aerolinea,
    manifiesto: v.manifiestoNumero,
    inicio,
    fin: cuando(v.finDescargueFecha, v.finDescargueHora),
    hijas: guias.filter(conMadre).length,
    documentos: [...deMaster, ...propias.map((f) => ({
      documento: f.guia,
      tipo: f.g?.tipo ?? '',
      bultos: f.piezasRec,
      peso: f.kilosRec,
      bultosMan: f.piezasMan,
      pesoMan: f.kilosMan,
      inconsistencia: inconsistenciaDe(f),
      sinConfirmar: f.piezasRec === null && f.kilosRec === null,
    }))],
  };
}

export const totales1207 = (f: Formulario1207) => ({
  bultos: f.documentos.reduce((a, x) => a + (x.bultos ?? 0), 0),
  peso: f.documentos.reduce((a, x) => a + (x.peso ?? 0), 0),
  conInconsistencia: f.documentos.filter((x) => x.inconsistencia).length,
  sinConfirmar: f.documentos.filter((x) => x.sinConfirmar).length,
});

/** Lo que falta para poder presentarlo. */
export function faltaEn1207(f: Formulario1207): string[] {
  const t = totales1207(f);
  return [
    f.manifiesto ? '' : 'el número del manifiesto de carga',
    f.inicio ? '' : 'la fecha de inicio del descargue',
    f.fin ? '' : 'la fecha de fin del descargue',
    f.documentos.length ? '' : 'los documentos de transporte del manifiesto',
    t.sinConfirmar ? `qué llegó de ${t.sinConfirmar} ${t.sinConfirmar === 1 ? 'guía' : 'guías'}` : '',
  ].filter(Boolean);
}

/* ───────────── La pantalla, una sola vez para los dos exportadores ───────────── */

const PANTALLA = 'Lo trae la pantalla';
const ESCOGER = 'Escógelo en la pantalla';

/** «Datos principales», en el orden de la pantalla. */
export const DATOS_1207 = (f: Formulario1207): [string, string][] => [
  ['Manifiesto de carga', f.manifiesto || 'FALTA'],
  ['Transportador · No. identificación', PANTALLA],
  ['Transportador · Nombre / Razón social', PANTALLA],
  ['Administración', PANTALLA],
  ['Fecha inicio descargue', f.inicio || 'FALTA'],
  ['Fecha fin descargue', f.fin || 'FALTA'],
  ['Documentos transporte no manifestados', 'NO'],
  ['Cantidad', '0'],
];

export const TIPO_DESCARGA = 'Descarga documentos directos y master nivel 1';

/** Por cada documento: lo que se escribe en la pantalla. */
export const COLUMNAS_1207 = ['No. documento transporte', 'Bultos descargados', 'Peso bruto descargado (Kg)', 'Lugar entrega', 'Justificación'];
/** Al lado, para revisar (no se escribe en la pantalla). */
export const REVISAR_1207 = ['Manifestado', 'Inconsistencia'];

const manifestado = (x: Documento1207) => [x.bultosMan === null ? '' : pzs(x.bultosMan), x.pesoMan === null ? '' : `${num(x.pesoMan, 1)} kg`].filter(Boolean).join(' · ') || '—';
export const celdas1207 = (x: Documento1207): string[] => [
  x.documento,
  x.bultos === null ? 'SIN CONFIRMAR' : num(x.bultos),
  x.peso === null ? 'SIN CONFIRMAR' : num(x.peso, 1),
  ESCOGER,
  x.inconsistencia ? 'Escríbela si la tienes' : '',
  manifestado(x),
  x.inconsistencia || 'Sin novedad',
];

const NOTA =
  'Formato 1207 de la DIAN, con las secciones y los nombres de su pantalla (Descargue de mercancías → Descargue de mercancía). Se diligencia y se envía en los servicios informáticos de la DIAN; este documento no se envía, sirve para pasarlo campo por campo y como soporte. ' +
  'Las columnas «Para revisar» no se escriben: la pantalla calcula sola los sobrantes y faltantes frente al manifiesto.';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clase = (v: string) => (v === 'FALTA' ? 'falta' : v === PANTALLA || v === ESCOGER || v === 'Escríbela si la tienes' ? 'q' : '');

export const nombre1207 = (f: Formulario1207): string => `Formato 1207 ${f.vuelo.replace(/\s+/g, '')} ${(f.fin || '').slice(0, 10)}`.trim();

/** Para imprimir o guardar como PDF: carta horizontal. */
export function html1207(f: Formulario1207): string {
  const t = totales1207(f);
  const datos = DATOS_1207(f)
    .map(([n, v]) => `<tr><th>${esc(n)}</th><td class="${clase(v)}">${esc(v)}</td></tr>`)
    .join('');
  const det = f.documentos
    .map((x) => {
      const c = celdas1207(x);
      return `<tr class="${x.inconsistencia ? 'mal' : ''}${x.sinConfirmar ? ' sc' : ''}">${c
        .map((v, i) => `<td class="${i === 1 || i === 2 ? 'n' : ''}${i >= 5 ? ' rv' : ''} ${clase(v)}">${esc(v)}</td>`)
        .join('')}</tr>`;
    })
    .join('');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(nombre1207(f))}</title><style>
@page{size:letter landscape;margin:12mm}
*{box-sizing:border-box}body{font:11px/1.35 Arial,Helvetica,sans-serif;color:#111;margin:0}
h1{font-size:15px;margin:0;text-transform:uppercase}h2{font-size:12px;margin:14px 0 6px;padding:4px 8px;background:#e6e6e6;border-left:4px solid #555}
.top{border-bottom:2px solid #111;padding-bottom:6px}.top p{margin:2px 0 0;color:#444}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px 6px;vertical-align:top;text-align:left}
.datos{width:62%}.datos th{width:46%;background:#f4f4f4;font-weight:400}.datos td{font-weight:700}
.det thead th{background:#eee;font-weight:700}.det thead th.rv{background:#fff;color:#555;font-weight:400;border-style:dashed}
td.rv{color:#555;border-style:dashed}.q{font-weight:400!important;color:#666;font-style:italic}.falta{color:#b00020}
.n{text-align:right;white-space:nowrap}tr.mal td.rv:last-child{color:#b00020;font-weight:700}tr.sc td{color:#b00020}
tfoot td{font-weight:700;background:#f4f4f4}.sel{margin:0;font-weight:700}
.nota{margin-top:10px;color:#444;font-size:10px}
</style></head><body>
<div class="top"><h1>Informe de descargue e inconsistencias · Formato 1207</h1><p>Vuelo ${esc(f.vuelo)}${f.aerolinea ? ` · ${esc(f.aerolinea)}` : ''} · ${t.conInconsistencia ? `${t.conInconsistencia} ${t.conInconsistencia === 1 ? 'documento con inconsistencia' : 'documentos con inconsistencia'}` : 'sin inconsistencias'}</p></div>
<h2>Datos principales</h2><table class="datos">${datos}</table>
<h2>Selección tipo descarga</h2><p class="sel">${esc(TIPO_DESCARGA)}</p>
<h2>Documentos de transporte</h2>
<table class="det"><thead><tr>${COLUMNAS_1207.map((c) => `<th>${esc(c)}</th>`).join('')}${REVISAR_1207.map((c) => `<th class="rv">Para revisar · ${esc(c)}</th>`).join('')}</tr></thead>
<tbody>${det}</tbody>
<tfoot><tr><td>Total · ${num(f.documentos.length)} documentos</td><td class="n">${num(t.bultos)}</td><td class="n">${num(t.peso, 1)}</td><td colspan="4"></td></tr></tfoot></table>
<h2>Informe mercancía no manifestada</h2><p class="sel">Ninguna</p>
${f.hijas ? `<p class="nota">${f.hijas} ${f.hijas === 1 ? 'guía hija va' : 'guías hijas van'} dentro de su máster. El detalle de cada hija lo informa el agente de carga en su propio formato 1207.</p>` : ''}
<p class="nota">${esc(NOTA)}</p>
</body></html>`;
}

export const MIME_XLSX_1207 = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
type WorkbookCtor = new () => import('exceljs').Workbook;

/** El mismo informe en Excel: hoja «Formato 1207», carta horizontal, con las secciones de la pantalla. */
export async function xlsx1207(f: Formulario1207): Promise<Blob> {
  const mod = (await import('exceljs')) as unknown as { default?: { Workbook: WorkbookCtor }; Workbook?: WorkbookCtor };
  const Workbook = (mod.default?.Workbook ?? mod.Workbook) as WorkbookCtor;
  const wb = new Workbook();
  wb.creator = 'Cortex';
  wb.created = new Date();
  const ws = wb.addWorksheet('Formato 1207', {
    views: [{ showGridLines: false }],
    pageSetup: { paperSize: 1 as never, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  ws.columns = [{ width: 26 }, { width: 14 }, { width: 18 }, { width: 22 }, { width: 24 }, { width: 24 }, { width: 26 }];
  const borde = { top: { style: 'thin' as const }, left: { style: 'thin' as const }, bottom: { style: 'thin' as const }, right: { style: 'thin' as const } };
  const gris = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFE6E6E6' } };
  const seccion = (t: string) => {
    ws.addRow([]);
    const r = ws.addRow([t]);
    ws.mergeCells(r.number, 1, r.number, 7);
    r.getCell(1).font = { bold: true };
    r.getCell(1).fill = gris;
  };
  ws.addRow(['INFORME DE DESCARGUE E INCONSISTENCIAS · FORMATO 1207']).font = { bold: true, size: 14 };
  ws.addRow([`Vuelo ${f.vuelo}${f.aerolinea ? ` · ${f.aerolinea}` : ''}`]);
  seccion('Datos principales');
  for (const [n, v] of DATOS_1207(f)) {
    const r = ws.addRow([n, '', v]);
    ws.mergeCells(r.number, 1, r.number, 2);
    ws.mergeCells(r.number, 3, r.number, 5);
    r.getCell(1).border = borde;
    r.getCell(3).border = borde;
    r.getCell(3).font = v === 'FALTA' ? { bold: true, color: { argb: 'FFB00020' } } : v === PANTALLA ? { italic: true, color: { argb: 'FF666666' } } : { bold: true };
  }
  seccion('Selección tipo descarga');
  ws.addRow([TIPO_DESCARGA]).font = { bold: true };
  seccion('Documentos de transporte');
  const h = ws.addRow([...COLUMNAS_1207, ...REVISAR_1207.map((c) => `Para revisar · ${c}`)]);
  h.eachCell((c, i) => {
    c.font = { bold: i <= 5, color: i > 5 ? { argb: 'FF555555' } : undefined };
    c.fill = i <= 5 ? gris : { type: 'pattern', pattern: 'none' };
    c.border = borde;
    c.alignment = { wrapText: true, vertical: 'top' };
  });
  const primera = h.number + 1;
  for (const x of f.documentos) {
    const r = ws.addRow([x.documento, x.bultos ?? 'SIN CONFIRMAR', x.peso ?? 'SIN CONFIRMAR', ESCOGER, x.inconsistencia ? 'Escríbela si la tienes' : '', manifestado(x), x.inconsistencia || 'Sin novedad']);
    r.eachCell({ includeEmpty: true }, (c, i) => {
      c.border = borde;
      if (i === 2) c.numFmt = '#,##0';
      if (i === 3) c.numFmt = '#,##0.0';
      if (i === 4 || i === 5) c.font = { italic: true, color: { argb: 'FF666666' } };
      if (i > 5) c.font = { color: { argb: i === 7 && x.inconsistencia ? 'FFB00020' : 'FF555555' }, bold: i === 7 && !!x.inconsistencia };
      if (x.sinConfirmar && (i === 2 || i === 3)) c.font = { bold: true, color: { argb: 'FFB00020' } };
    });
  }
  if (f.documentos.length) {
    const ult = primera + f.documentos.length - 1;
    const tot = ws.addRow([`Total · ${f.documentos.length} documentos`, { formula: `SUM(B${primera}:B${ult})` }, { formula: `SUM(C${primera}:C${ult})` }]);
    tot.font = { bold: true };
    tot.getCell(2).numFmt = '#,##0';
    tot.getCell(3).numFmt = '#,##0.0';
  }
  seccion('Informe mercancía no manifestada');
  ws.addRow(['Ninguna']).font = { bold: true };
  ws.addRow([]);
  const n = ws.addRow([`${f.hijas ? `${f.hijas} ${f.hijas === 1 ? 'guía hija va' : 'guías hijas van'} dentro de su máster; el detalle de cada hija lo informa el agente de carga. ` : ''}${NOTA}`]);
  ws.mergeCells(n.number, 1, n.number, 7);
  n.height = 48;
  n.getCell(1).alignment = { wrapText: true, vertical: 'top' };
  n.getCell(1).font = { size: 9, color: { argb: 'FF444444' } };
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: MIME_XLSX_1207 });
}
