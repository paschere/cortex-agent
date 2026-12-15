import type { SdkRow } from '@cortex/app-sdk';
import { T, traerTodo } from './datos';
import { isoBogota, msDeIso } from './documental';
import { N } from './formato';
import { hoyBogota } from './tiempo';
import { JORNADA_DIA_H, calcular } from './horas';
import type { Horas, Marca } from './horas';
import { actualizarSS, insertarSS } from './enVivo';

/** TURNOS: la persona marca entrada y salida; el supervisor aprueba y de ahí salen las horas extras. */

export const T_TURNOS = 'turnos_operacion';
export const T_PERSONAS = 'personas_operacion';
export const T_SALARIOS = 'salarios_operacion';

export interface Turno {
  id: string;
  persona: string;
  personaId: string;
  fecha: string;
  entrada: number | null;
  salida: number | null;
  /** Las horas que dejó en firme el supervisor (mandan sobre las marcadas). */
  entradaOk: number | null;
  salidaOk: number | null;
  descanso: number;
  estado: string;
  zonaEntrada: string;
  nota: string;
  aprobadoPor: string;
  creado: number;
}

export function aTurno(r: SdkRow): Turno {
  const v = r.values;
  const entrada = msDeIso(v.entrada);
  const salida = msDeIso(v.salida);
  return {
    id: r.id,
    persona: T(v.persona) || 'Sin nombre',
    personaId: T(v.persona_id),
    fecha: T(v.fecha).slice(0, 10) || (entrada ? hoyBogota(entrada) : ''),
    entrada,
    salida,
    entradaOk: msDeIso(v.entrada_aprobada),
    salidaOk: msDeIso(v.salida_aprobada),
    descanso: N(v.descanso_min),
    estado: T(v.aprobacion) === 'Aprobado' ? 'Aprobado' : salida ? 'Por aprobar' : 'En turno',
    zonaEntrada: T(v.zona_entrada),
    nota: T(v.nota_supervisor),
    aprobadoPor: T(v.aprobado_por),
    creado: Date.parse(r.created_at),
  };
}

export const inicioDe = (t: Turno): number | null => t.entradaOk ?? t.entrada;
export const finDe = (t: Turno): number | null => t.salidaOk ?? t.salida;

/** Un turno abierto hace más de 16 horas: a la persona se le olvidó marcar la salida. */
export const olvidado = (t: Turno, ahora: number): boolean => t.estado === 'En turno' && !!t.entrada && ahora - t.entrada > 16 * 3600_000;

/** La hora la pone el teléfono: si el servidor la recibió mucho después, se marcó sin señal o se cambió el reloj. */
export const tardio = (t: Turno): boolean => !!t.entrada && Math.abs(t.creado - t.entrada) > 15 * 60_000;

export async function cargarTurnos(max = 1000): Promise<Turno[]> {
  return (await traerTodo(T_TURNOS, { order: { field: 'entrada', dir: 'desc' } }, max)).map(aTurno);
}

export const marcarEntrada = (zona: string, personaId: string) => insertarSS(T_TURNOS, { persona_id: personaId, entrada: isoBogota(Date.now()), ...(zona ? { zona_entrada: zona } : {}) });
export const marcarSalida = (id: string, zona: string) => actualizarSS(T_TURNOS, id, { salida: isoBogota(Date.now()), ...(zona ? { zona_salida: zona } : {}) });

export interface PersonaTurno {
  id: string;
  personaId: string;
  persona: string;
  horasDia: number;
}
export const aPersonaTurno = (r: SdkRow): PersonaTurno => ({ id: r.id, personaId: T(r.values.persona_id), persona: T(r.values.persona) || r.label, horasDia: N(r.values.horas_dia) || JORNADA_DIA_H });

export interface Salario {
  id: string;
  personaId: string;
  salario: number;
}
export const aSalario = (r: SdkRow): Salario => ({ id: r.id, personaId: T(r.values.persona_id), salario: N(r.values.salario_mensual) });

export const aMarca = (t: Turno): Marca | null => {
  const e = inicioDe(t);
  const s = finDe(t);
  return e && s ? { id: t.id, entrada: e, salida: s, descanso: t.descanso } : null;
};

/** Horas por turno de varias personas: cada una con su jornada y en su semana. */
export function horasPorTurno(turnos: Turno[], personas: PersonaTurno[]): Map<string, Horas> {
  const por = new Map<string, Turno[]>();
  for (const t of turnos) por.set(t.personaId || t.persona, [...(por.get(t.personaId || t.persona) ?? []), t]);
  const out = new Map<string, Horas>();
  for (const [k, ts] of por) {
    const jornada = personas.find((p) => p.personaId === k)?.horasDia ?? JORNADA_DIA_H;
    for (const [id, h] of calcular(ts.map(aMarca).filter((m): m is Marca => !!m), jornada)) out.set(id, h);
  }
  return out;
}

/** Quincena de una fecha: del 1 al 15 o del 16 al fin de mes. */
export function quincenaDe(fecha: string): { desde: string; hasta: string } {
  const mes = fecha.slice(0, 7);
  if (Number(fecha.slice(8, 10)) <= 15) return { desde: `${mes}-01`, hasta: `${mes}-15` };
  const [y, m] = mes.split('-').map(Number) as [number, number];
  return { desde: `${mes}-16`, hasta: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}

