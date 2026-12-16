import type { SdkRow } from '@cortex/app-sdk';
import { T, archivos, relId } from './datos';
import type { Archivo, Guia, Prealerta, Vuelo } from './datos';
import type { Tramite } from './documental';
import { SIN_LLEGAR } from './marcha';
import { normGuia, normNombre } from './manifiesto';

/**
 * LOS DOCUMENTOS DE CADA VUELO — qué se pide, cuándo y qué falta.
 * La lista vive en la tabla `documentos_requeridos`: la empresa la cambia sin tocar código.
 * Lo que ya entró por otro lado (el manifiesto leído, el documento de la prealerta, el acuse de la DIAN)
 * cuenta solo: a nadie se le pide dos veces el mismo papel.
 */

export const MOMENTOS = ['Con el manifiesto', 'Al terminar el descargue', 'Al presentar en la DIAN'] as const;
export const UNO_POR = ['Vuelo', 'Guía', 'Trámite de la DIAN'] as const;

export interface Requerido {
  id: string;
  documento: string;
  momento: string;
  unoPor: string;
  obligatorio: boolean;
  activo: boolean;
  orden: number;
}

const no = (v: unknown) => /^no$/i.test(T(v));
export function aRequerido(r: SdkRow): Requerido {
  const v = r.values;
  return { id: r.id, documento: T(v.documento) || r.label, momento: T(v.momento) || MOMENTOS[0], unoPor: T(v.uno_por) || 'Vuelo', obligatorio: !no(v.obligatorio), activo: !no(v.activo), orden: Number(v.orden) || 99 };
}

export interface Doc {
  id: string;
  vueloId: string;
  vuelo: string;
  documento: string;
  guia: string;
  archivo: Archivo[];
  noAplica: boolean;
  subidoPor: string;
  enDrive: string;
  carpeta: string;
  creado: string;
}

export function aDoc(r: SdkRow): Doc {
  const v = r.values;
  return { id: r.id, vueloId: relId(v.vuelo), vuelo: T(v.vuelo), documento: T(v.documento) || r.label, guia: T(v.guia), archivo: archivos(v.archivo), noAplica: T(v.estado) === 'No aplica', subidoPor: T(v.subido_por), enDrive: T(v.enlace_drive), carpeta: T(v.carpeta_drive), creado: r.created_at };
}

/** Dónde se guarda lo que se suba para este renglón. */
export type Destino = { tipo: 'manifiesto' } | { tipo: 'doc'; docId?: string } | { tipo: 'tramite'; id: string };

export interface Papel {
  clave: string;
  documento: string;
  /** La guía o el trámite del que es. */
  de: string;
  guia: string;
  estado: 'listo' | 'falta' | 'despues' | 'noaplica';
  obligatorio: boolean;
  momento: string;
  archivos: Archivo[];
  enDrive: string;
  destino: Destino;
  /** Fila que lo marcó «No aplica». */
  docId: string;
}

export interface DatosPapeles {
  requeridos: Requerido[];
  docs: Doc[];
  prealertas: Prealerta[];
  guias: Guia[];
  tramites: Tramite[];
}

const esManifiesto = (n: string) => /^\s*manifiesto/i.test(n);
const esMadre = (tipo: string) => /m[aá]ster|madre|mawb/i.test(tipo);
const esDeMaster = (n: string) => /m[aá]ster|mawb/i.test(n);
const esDeHija = (n: string) => /\bhij[ao]|hawb/i.test(n);
/** Mismo nombre sin contar tildes ni mayúsculas. */
const igual = (a: string, b: string) => normNombre(a) === normNombre(b);

export function papelesDe(v: Vuelo, d: DatosPapeles): Papel[] {
  const enTierra = !SIN_LLEGAR.includes(v.estado) && v.estado !== 'Cancelado';
  const contado = v.estado === 'Recibido' || v.estado === 'Cerrado';
  const toca = (m: string) => (m === MOMENTOS[2] ? d.tramites.some((t) => t.estado === 'Presentado') : m === MOMENTOS[1] ? contado : enTierra || d.guias.length > 0);
  const out: Papel[] = [];
  const usados = new Set<string>();

  const poner = (r: Requerido, de: string, guia: string, propios: Archivo[], enDrive: string, destino: Destino, momento = toca(r.momento)) => {
    const filas = d.docs.filter((x) => igual(x.documento, r.documento) && normGuia(x.guia) === normGuia(guia));
    for (const f of filas) usados.add(f.id);
    const arch = [...propios, ...filas.flatMap((f) => f.archivo)];
    const na = filas.find((f) => f.noAplica);
    const vacia = filas.find((f) => !f.archivo.length && !f.noAplica);
    out.push({
      clave: `${r.id}|${guia || de}`,
      documento: r.documento,
      de,
      guia,
      estado: arch.length ? 'listo' : na ? 'noaplica' : momento ? 'falta' : 'despues',
      obligatorio: r.obligatorio,
      momento: r.momento,
      archivos: arch,
      enDrive: filas.find((f) => f.enDrive)?.enDrive || enDrive,
      destino: destino.tipo === 'doc' ? { tipo: 'doc', docId: vacia?.id } : destino,
      docId: na?.id ?? '',
    });
  };

  for (const r of d.requeridos.filter((x) => x.activo).sort((a, b) => a.orden - b.orden)) {
    if (r.unoPor === 'Guía') {
      // Cada papel va con su clase de guía: la máster con las madres (y las directas), la hija sólo con las hijas.
      if (esDeMaster(r.documento)) {
        const masters = new Map<string, string>();
        for (const g of d.guias) {
          const n = esMadre(g.tipo) || /directa/i.test(g.tipo) ? g.guia : g.madre;
          if (n && !masters.has(normGuia(n))) masters.set(normGuia(n), n);
        }
        if (!masters.size) poner(r, '', '', [], '', { tipo: 'doc' });
        for (const n of masters.values()) poner(r, n, n, d.prealertas.filter((p) => normGuia(p.guia) === normGuia(n)).flatMap((p) => p.documento), '', { tipo: 'doc' });
        continue;
      }
      for (const g of d.guias) {
        if (esMadre(g.tipo) || (esDeHija(r.documento) && /directa/i.test(g.tipo))) continue;
        const pre = d.prealertas.filter((p) => p.id === g.prealertaId || normGuia(p.guia) === normGuia(g.guia));
        poner(r, g.guia, g.guia, pre.flatMap((p) => p.documento), pre.find((p) => p.enDrive)?.enDrive ?? '', { tipo: 'doc' });
      }
    } else if (r.unoPor === 'Trámite de la DIAN') {
      for (const t of d.tramites) if (t.estado !== 'No aplica') poner(r, t.tramite, '', t.soporte, t.enDrive, { tipo: 'tramite', id: t.id }, t.estado === 'Presentado');
    } else {
      const man = esManifiesto(r.documento);
      poner(r, '', '', man ? v.manifiestoArchivo : [], man ? v.manifiestoDrive : '', man ? { tipo: 'manifiesto' } : { tipo: 'doc' });
    }
  }
  // Lo que alguien subió sin que estuviera en la lista también se ve.
  for (const x of d.docs)
    if (!usados.has(x.id) && x.archivo.length)
      out.push({ clave: x.id, documento: x.documento, de: x.guia, guia: x.guia, estado: 'listo', obligatorio: false, momento: '', archivos: x.archivo, enDrive: x.enDrive, destino: { tipo: 'doc', docId: x.id }, docId: '' });
  if (v.documentos.length) out.push({ clave: 'otros', documento: 'Otros documentos del vuelo', de: '', guia: '', estado: 'listo', obligatorio: false, momento: '', archivos: v.documentos, enDrive: '', destino: { tipo: 'doc' }, docId: '' });
  return out;
}

export const faltanDe = (ps: Papel[]): Papel[] => ps.filter((p) => p.estado === 'falta' && p.obligatorio);
export const carpetaDe = (v: Vuelo, docs: Doc[]): string => v.carpeta || docs.find((d) => d.carpeta)?.carpeta || '';

/** «el manifiesto de carga y 2 guías hijas»: lo que falta, sin repetir. */
export function frasePapeles(ps: Papel[]): string {
  const m = new Map<string, number>();
  for (const p of ps) m.set(p.documento, (m.get(p.documento) ?? 0) + 1);
  const xs = [...m.entries()].map(([k, n]) => (n > 1 ? `${k} (${n})` : k));
  return xs.length > 2 ? `${xs.slice(0, 2).join(', ')} y ${xs.length - 2} más` : xs.join(' y ');
}
