import type { Vuelo } from './datos';
import { fechaCorta, hhmm, minTxt } from './formato';
import { difMinutos, minutosHasta } from './tiempo';

/** CÓMO VA UN VUELO, en una frase que entiende cualquiera. */

export interface Marcha {
  frase: string;
  tono: '' | 'bad' | 'warn' | 'good';
  /** Pasos: llegó · descargado · contado · cerrado. 1 = hecho; entre 0 y 1 = en eso. */
  pasos: number[];
  tarde: boolean;
}

export const SIN_LLEGAR = ['Programado', 'En camino', 'Demorado'];
export const PASOS = ['Llegó', 'Descargado', 'Contado', 'Cerrado'];

/** Minutos de retraso de la hora estimada actual frente a la programada. */
export const retraso = (v: Vuelo): number => (v.hora && v.horaActual ? (difMinutos(v.hora, v.horaActual) ?? 0) : 0);
const primer = (s: string) => s.split(/[,\s]/)[0] ?? '';

export function marchaDe(v: Vuelo, ahora = Date.now()): Marcha {
  const r = retraso(v);
  if (v.estado === 'Cancelado') return { frase: 'Cancelado', tono: '', pasos: [0, 0, 0, 0], tarde: false };
  if (SIN_LLEGAR.includes(v.estado)) {
    const min = minutosHasta(v.fecha, v.horaActual, ahora);
    const pasado = min !== null && min < -5;
    const tarde = v.estado === 'Demorado' || r >= 15 || (min !== null && min < -15);
    const llega = min === null ? 'Sin hora de llegada' : pasado ? `Debió llegar hace ${minTxt(-min)}` : min < 1 ? 'Debe estar llegando' : min < 12 * 60 ? `Llega en ${minTxt(min)}` : `Llega el ${fechaCorta(v.fecha)}`;
    return { frase: r >= 15 ? `Demorado ${minTxt(r)}. ${llega}` : llega, tono: tarde ? (pasado ? 'bad' : 'warn') : '', pasos: [0, 0, 0, 0], tarde };
  }
  if (v.estado === 'Aterrizó') {
    const h = v.llegadaHora ? minutosHasta(v.fecha, v.llegadaHora, ahora) : null;
    const hace = h === null ? 'En tierra' : `En tierra hace ${minTxt(-h)}`;
    return { frase: v.asignados ? `${hace}. Falta que ${primer(v.asignados)} empiece` : `${hace}. Falta asignarlo`, tono: 'bad', pasos: [1, 0, 0, 0], tarde: false };
  }
  if (v.estado === 'En atención') {
    if (v.finDescargueHora) return { frase: `Descargado a las ${hhmm(v.finDescargueHora)}. Contando la carga`, tono: '', pasos: [1, 1, 0.5, 0], tarde: false };
    const p = v.palletsEsp && v.palletsRec ? Math.min(0.95, v.palletsRec / v.palletsEsp) : 0.35;
    const van = v.palletsRec ? `. Van ${v.palletsRec} de ${v.palletsEsp} pallets` : '';
    return { frase: `Descargando desde las ${hhmm(v.tomadoHora || v.llegadaHora)}${van}`, tono: '', pasos: [1, p, 0, 0], tarde: false };
  }
  if (v.estado === 'Recibido') return { frase: v.inconsistencias ? `Contado, con ${v.inconsistencias} diferencias. Falta cerrarlo` : 'Contado. Falta cerrarlo', tono: 'warn', pasos: [1, 1, 1, 0], tarde: false };
  return { frase: v.cierreHora ? `Terminado a las ${hhmm(v.cierreHora)}` : 'Terminado', tono: 'good', pasos: [1, 1, 1, 1], tarde: false };
}
