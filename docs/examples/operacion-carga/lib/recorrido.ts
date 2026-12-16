import type { Guia, Prealerta, Vuelo } from './datos';
import { cruzarTresVias, duracion, esActivo, resumenCruce, semaforo, sinConfirmar } from './documental';
import type { AvisoCliente, FilaCruce, Plazo, Tramite } from './documental';
import { kg, num } from './formato';
import { faltanDe, frasePapeles } from './documentos';
import type { Papel } from './documentos';
import { normNombre, prealertasDelVuelo } from './manifiesto';
import { SIN_LLEGAR, marchaDe } from './marcha';
import { minutosHasta } from './tiempo';

/**
 * EL RECORRIDO DE UN VUELO PARA EL DOCUMENTAL — una sola regla que dice en qué paso va y qué sigue.
 * La bandeja, la lista y el detalle leen de aquí, así nunca se contradicen.
 */

export type PasoId = 'prealertas' | 'manifiesto' | 'llegada' | 'diferencias' | 'dian' | 'clientes' | 'documentos';

export interface PasoDoc {
  id: PasoId;
  titulo: string;
  /** hecho · toca (depende del documental) · espera (todavía no se puede o es opcional). */
  estado: 'hecho' | 'toca' | 'espera';
  frase: string;
}

export interface Recorrido {
  pasos: PasoDoc[];
  /** El paso que le toca ahora al documental; null = no hay nada por hacer en este momento. */
  toca: PasoId | null;
  /** El botón de lo que sigue: «Cargar el manifiesto». */
  accion: string;
  /** Una frase con lo que sigue, o con lo que se está esperando. */
  frase: string;
  tono: '' | 'bad' | 'warn' | 'good';
  terminado: boolean;
  /** El trámite de la DIAN que vence primero. */
  tramite: Tramite | null;
}

export const TITULO_PASO: Record<PasoId, string> = { prealertas: 'Prealertas', manifiesto: 'Manifiesto', llegada: 'Llegada', diferencias: 'Diferencias', dian: 'DIAN', clientes: 'Clientes', documentos: 'Documentos' };
export const ORDEN_PASOS: PasoId[] = ['prealertas', 'manifiesto', 'llegada', 'diferencias', 'dian', 'clientes', 'documentos'];

const cuantos = (n: number, uno: string, varios: string) => `${num(n)} ${n === 1 ? uno : varios}`;
export const esInforme = (t: Tramite): boolean => /informe/i.test(t.tramite) && !/justific/i.test(t.tramite);
const avisado = (a: AvisoCliente): boolean => a.estado === 'Enviado' || a.estado === 'Respondido';

/** Las prealertas de un vuelo: las de su número y fecha, más las enlazadas a mano. */
export function prealertasDe(v: Vuelo, todas: Prealerta[]): Prealerta[] {
  const porNumero = prealertasDelVuelo(todas, v.numero, v.fecha);
  const ids = new Set(porNumero.map((p) => p.id));
  return [...porNumero, ...todas.filter((p) => p.vueloId === v.id && !ids.has(p.id))];
}

/** Clientes con novedades a los que todavía no se les ha avisado. */
export function clientesSinAvisar(filas: FilaCruce[], avisos: AvisoCliente[]): { conNovedad: string[]; todos: string[] } {
  const ya = new Set(avisos.filter(avisado).flatMap((a) => [a.clienteId, normNombre(a.cliente)]).filter(Boolean));
  const todos = new Map<string, { nombre: string; mal: boolean }>();
  for (const f of filas) {
    if (!f.g) continue;
    const k = f.clienteId || normNombre(f.cliente);
    if (!k || ya.has(k) || ya.has(normNombre(f.cliente))) continue;
    const hay = todos.get(k);
    todos.set(k, { nombre: f.cliente, mal: (hay?.mal ?? false) || f.estado !== 'Coincide' });
  }
  const xs = [...todos.values()];
  return { conNovedad: xs.filter((x) => x.mal).map((x) => x.nombre), todos: xs.map((x) => x.nombre) };
}

export interface DatosRecorrido {
  prealertas: Prealerta[];
  guias: Guia[];
  tramites: Tramite[];
  avisos: AvisoCliente[];
  plazos: Plazo[];
  /** Si ya se calculó el cruce, se reutiliza. */
  filas?: FilaCruce[];
  /** Los documentos del vuelo (papelesDe). Sin ellos el paso no estorba. */
  papeles?: Papel[];
}

export function recorridoDe(v: Vuelo, d: DatosRecorrido, ahora = Date.now()): Recorrido {
  const filas = d.filas ?? cruzarTresVias(d.prealertas, d.guias, v);
  const dif = resumenCruce(filas).inconsistencias;
  const faltaDecir = sinConfirmar(d.guias, v).length;
  const marcha = marchaDe(v, ahora);
  const enTierra = !SIN_LLEGAR.includes(v.estado) && v.estado !== 'Cancelado';
  const contado = v.estado === 'Recibido' || v.estado === 'Cerrado';
  const conManifiesto = d.guias.length > 0;
  const activos = d.tramites.filter(esActivo).sort((a, b) => (a.venceMs ?? Infinity) - (b.venceMs ?? Infinity));
  const presentados = d.tramites.filter((t) => t.estado === 'Presentado');
  const tramite = activos[0] ?? null;
  const horas = tramite ? (d.plazos.find((p) => normNombre(p.tramite) === normNombre(tramite.tramite))?.avisarHorasAntes ?? 3) : 3;
  const reloj = tramite ? semaforo(tramite, ahora, horas) : null;
  const informe = d.tramites.find(esInforme);
  const porEnviar = d.avisos.filter((a) => a.estado === 'Por enviar').length;
  const sin = clientesSinAvisar(filas, d.avisos);

  const paso = (id: PasoId, estado: PasoDoc['estado'], frase: string): PasoDoc => ({ id, titulo: TITULO_PASO[id], estado, frase });
  const vivas = d.prealertas.filter((p) => p.estado !== 'Duplicada');

  const prealertas = vivas.length
    ? paso('prealertas', 'hecho', cuantos(vivas.length, 'guía anunciada', 'guías anunciadas'))
    : paso('prealertas', conManifiesto ? 'hecho' : 'espera', conManifiesto ? 'Nadie anunció carga' : 'Todavía nadie anuncia carga');

  const manifiesto = conManifiesto
    ? paso('manifiesto', 'hecho', `${cuantos(d.guias.length, 'guía', 'guías')} · ${kg(d.guias.reduce((a, g) => a + g.kilosEsp, 0))}`)
    : paso('manifiesto', 'toca', 'Falta cargarlo');

  const llegada = ((): PasoDoc => {
    if (!enTierra) {
      const min = minutosHasta(v.fecha, v.horaActual, ahora);
      return min !== null && min < -60 ? paso('llegada', 'toca', marcha.frase) : paso('llegada', 'espera', marcha.frase);
    }
    if (contado && !v.finDescargueHora) return paso('llegada', 'toca', 'Falta la hora en que terminó el descargue');
    return paso('llegada', contado ? 'hecho' : 'espera', contado ? 'Descargado y contado' : marcha.frase);
  })();

  const diferencias = ((): PasoDoc => {
    if (!conManifiesto) return paso('diferencias', 'espera', 'Cuando esté el manifiesto');
    if (!contado) return paso('diferencias', 'espera', dif ? `${cuantos(dif, 'diferencia', 'diferencias')} hasta ahora` : 'Cuadra hasta ahora');
    if (faltaDecir && informe?.estado !== 'Presentado') return paso('diferencias', 'toca', `Falta confirmar qué llegó de ${cuantos(faltaDecir, 'guía', 'guías')}`);
    if (!dif) return paso('diferencias', 'hecho', 'Todo cuadra');
    if (informe?.estado === 'Presentado') return paso('diferencias', 'hecho', `${cuantos(dif, 'diferencia informada', 'diferencias informadas')}`);
    if (informe?.borrador.trim()) return paso('diferencias', 'hecho', `${cuantos(dif, 'diferencia', 'diferencias')}, en el informe`);
    return paso('diferencias', informe && esActivo(informe) ? 'toca' : 'espera', cuantos(dif, 'diferencia', 'diferencias'));
  })();

  const dian = tramite
    ? paso('dian', 'toca', reloj?.vencido ? `Vencido hace ${duracion((tramite.venceMs ?? ahora) - ahora)}` : (reloj?.texto ?? ''))
    : presentados.length
      ? paso('dian', 'hecho', cuantos(presentados.length, 'trámite presentado', 'trámites presentados'))
      : paso('dian', contado && conManifiesto ? 'hecho' : 'espera', contado && !conManifiesto ? 'Cuando esté el manifiesto' : contado ? 'Nada por presentar' : enTierra ? 'Cuando termine el descargue' : 'Cuando el vuelo aterrice');

  const clientes = ((): PasoDoc => {
    if (porEnviar) return paso('clientes', 'toca', cuantos(porEnviar, 'aviso por enviar', 'avisos por enviar'));
    if (!contado || !conManifiesto) return paso('clientes', 'espera', contado ? 'Cuando esté el manifiesto' : 'Cuando se cuente la carga');
    if (sin.conNovedad.length) return paso('clientes', 'toca', cuantos(sin.conNovedad.length, 'cliente con novedad sin avisar', 'clientes con novedad sin avisar'));
    return sin.todos.length ? paso('clientes', 'espera', 'Sin novedades que avisar') : paso('clientes', 'hecho', 'Clientes avisados');
  })();

  const papeles = d.papeles ?? [];
  const sinPapel = faltanDe(papeles);
  const documentos = ((): PasoDoc => {
    if (sinPapel.length) return paso('documentos', 'toca', sinPapel.length === 1 ? `Falta ${frasePapeles(sinPapel)}` : `Faltan ${num(sinPapel.length)}`);
    const cuentan = papeles.filter((p) => p.obligatorio && p.estado !== 'noaplica');
    const listos = cuentan.filter((p) => p.estado === 'listo').length;
    if (cuentan.length) return paso('documentos', listos === cuentan.length && contado ? 'hecho' : 'espera', listos === cuentan.length ? 'Están todos' : `${listos} de ${cuentan.length}`);
    return paso('documentos', contado ? 'hecho' : 'espera', papeles.length ? cuantos(papeles.length, 'documento', 'documentos') : 'Ninguno por ahora');
  })();

  const pasos = [prealertas, manifiesto, llegada, diferencias, dian, clientes, documentos];
  const cancelado = v.estado === 'Cancelado';
  const sigue = cancelado ? undefined : pasos.find((p) => p.estado === 'toca');
  const terminado = cancelado || (!sigue && contado);

  const [accion, frase] = ((): [string, string] => {
    if (cancelado) return ['', 'Vuelo cancelado'];
    switch (sigue?.id) {
      case 'manifiesto':
        return ['Cargar el manifiesto', enTierra ? 'Ya está en tierra y falta el manifiesto' : 'Falta cargar el manifiesto'];
      case 'llegada':
        return enTierra ? ['Anotar el fin del descargue', 'Falta la hora en que terminó el descargue'] : ['Anotar la llegada', `${marcha.frase}. ¿Ya llegó?`];
      case 'diferencias':
        if (faltaDecir) return ['Confirmar qué llegó', diferencias.frase];
        return ['Revisar las diferencias', `Hay ${cuantos(dif, 'diferencia', 'diferencias')} por revisar`];
      case 'dian':
        return tramite?.borrador.trim() ? ['Presentar en la DIAN', `Falta presentar: ${tramite.tramite}`] : ['Preparar para la DIAN', `Falta preparar: ${tramite?.tramite ?? ''}`];
      case 'clientes':
        return ['Avisar a los clientes', clientes.frase];
      case 'documentos':
        return ['Completar los documentos', `Falta: ${frasePapeles(sinPapel)}`];
      default:
        return ['', contado ? 'Todo listo' : marcha.frase];
    }
  })();

  return {
    pasos,
    toca: sigue?.id ?? null,
    accion,
    frase,
    tono: terminado ? 'good' : sigue ? (reloj?.vencido || (sigue.id === 'manifiesto' && enTierra) ? 'bad' : 'warn') : '',
    terminado,
    tramite,
  };
}

/** Para ordenar: lo vencido y lo que vence antes; luego lo que ya está en tierra; luego por llegada. */
export function urgencia(v: Vuelo, r: Recorrido): number {
  if (r.tramite?.venceMs) return r.tramite.venceMs;
  const dia = Date.parse(`${v.fecha}T${(v.horaActual || '23:59').slice(0, 5)}:00-05:00`) || 0;
  return (SIN_LLEGAR.includes(v.estado) ? 2e15 : 1e15) + dia;
}
