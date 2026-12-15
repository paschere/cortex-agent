/**
 * HORAS DEL TURNO → horas extras y recargos (Colombia). Funciones puras: reciben entradas y salidas, devuelven minutos.
 * Reglas vigentes: jornada máxima 42 h a la semana (Ley 2101 de 2021), noche desde las 19:00 (Ley 2466 de 2025),
 * dominical y festivo 90 % desde el 1-jul-2026 y 100 % desde el 1-jul-2027. Los recargos se suman entre sí.
 * Un minuto es extra cuando pasa la jornada del día de esa persona o las 42 horas de la semana.
 */

export const JORNADA_DIA_H = 8;
export const SEMANA_H = 42;
export const HORAS_MES = 210;
const MIN = 60_000;
const BOG = -5 * 3600_000;

export interface Marca {
  id: string;
  entrada: number;
  salida: number;
  /** Minutos de descanso que no se pagan (se descuentan del centro del turno). */
  descanso?: number;
}

/** Minutos por clase de hora. Cada minuto cae en una sola clase. */
export interface Horas {
  ordinaria: number;
  nocturna: number;
  festiva: number;
  festivaNocturna: number;
  extraDiurna: number;
  extraNocturna: number;
  extraFestivaDiurna: number;
  extraFestivaNocturna: number;
}

export const CLASES: { id: keyof Horas; titulo: string; corto: string; extra: boolean }[] = [
  { id: 'ordinaria', titulo: 'Ordinarias de día', corto: 'Día', extra: false },
  { id: 'nocturna', titulo: 'Ordinarias de noche', corto: 'Noche', extra: false },
  { id: 'festiva', titulo: 'Domingo o festivo, de día', corto: 'Festivo día', extra: false },
  { id: 'festivaNocturna', titulo: 'Domingo o festivo, de noche', corto: 'Festivo noche', extra: false },
  { id: 'extraDiurna', titulo: 'Extras de día', corto: 'Extra día', extra: true },
  { id: 'extraNocturna', titulo: 'Extras de noche', corto: 'Extra noche', extra: true },
  { id: 'extraFestivaDiurna', titulo: 'Extras en festivo, de día', corto: 'Extra festivo día', extra: true },
  { id: 'extraFestivaNocturna', titulo: 'Extras en festivo, de noche', corto: 'Extra festivo noche', extra: true },
];

export const vacias = (): Horas => ({ ordinaria: 0, nocturna: 0, festiva: 0, festivaNocturna: 0, extraDiurna: 0, extraNocturna: 0, extraFestivaDiurna: 0, extraFestivaNocturna: 0 });
export const sumar = (a: Horas, b: Horas): Horas => {
  const o = vacias();
  for (const c of CLASES) o[c.id] = a[c.id] + b[c.id];
  return o;
};
export const totalMin = (h: Horas): number => CLASES.reduce((t, c) => t + h[c.id], 0);
export const extrasMin = (h: Horas): number => CLASES.reduce((t, c) => t + (c.extra ? h[c.id] : 0), 0);

/* ── Festivos ── */

const dia = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const masDias = (d: string, n: number) => dia(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000);
const dow = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();
const alLunes = (d: string) => masDias(d, (8 - dow(d)) % 7);

function pascua(y: number): string {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dd = ((h + l - 7 * m + 114) % 31) + 1;
  return `${y}-${String(mes).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

const cache = new Map<number, Set<string>>();
export function festivos(y: number): Set<string> {
  let s = cache.get(y);
  if (s) return s;
  const p = pascua(y);
  s = new Set([
    ...['01-01', '05-01', '07-20', '08-07', '12-08', '12-25'].map((x) => `${y}-${x}`),
    ...['01-06', '03-19', '06-29', '08-15', '10-12', '11-01', '11-11'].map((x) => alLunes(`${y}-${x}`)),
    masDias(p, -3),
    masDias(p, -2),
    ...[39, 60, 68].map((n) => alLunes(masDias(p, n))),
  ]);
  cache.set(y, s);
  return s;
}
export const esFestivo = (d: string): boolean => dow(d) === 0 || festivos(Number(d.slice(0, 4))).has(d);

/* ── Cálculo ── */

/** Día de Bogotá de un instante. */
export const diaDe = (ms: number): string => dia(ms + BOG);
/** Lunes de la semana de una fecha. */
export const lunesDe = (d: string): string => masDias(d, -((dow(d) + 6) % 7));

/** Horas de cada turno de UNA persona. Los turnos pueden venir en cualquier orden y de varias semanas. */
export function calcular(marcas: Marca[], jornadaDiaH = JORNADA_DIA_H): Map<string, Horas> {
  const out = new Map<string, Horas>();
  const porSemana = new Map<string, number>();
  const porDia = new Map<string, number>();
  for (const m of [...marcas].sort((a, b) => a.entrada - b.entrada)) {
    const h = vacias();
    out.set(m.id, h);
    const n = Math.round((m.salida - m.entrada) / MIN);
    if (!(n > 0) || n > 36 * 60) continue;
    const fecha = diaDe(m.entrada);
    const semana = lunesDe(fecha);
    const desc = Math.min(Math.max(0, Math.round(m.descanso ?? 0)), n);
    const desde = Math.floor((n - desc) / 2);
    let enDia = porDia.get(fecha) ?? 0;
    let enSemana = porSemana.get(semana) ?? 0;
    for (let i = 0; i < n; i++) {
      if (i >= desde && i < desde + desc) continue;
      const t = m.entrada + i * MIN;
      const hora = new Date(t + BOG).getUTCHours();
      const noche = hora >= 19 || hora < 6;
      const fest = esFestivo(diaDe(t));
      const extra = enDia >= jornadaDiaH * 60 || enSemana >= SEMANA_H * 60;
      if (extra) h[fest ? (noche ? 'extraFestivaNocturna' : 'extraFestivaDiurna') : noche ? 'extraNocturna' : 'extraDiurna'] += 1;
      else {
        h[fest ? (noche ? 'festivaNocturna' : 'festiva') : noche ? 'nocturna' : 'ordinaria'] += 1;
        enSemana += 1;
      }
      enDia += 1;
    }
    porDia.set(fecha, enDia);
    porSemana.set(semana, enSemana);
  }
  return out;
}

export const recargoFestivo = (d: string): number => (d >= '2027-07-01' ? 1 : d >= '2026-07-01' ? 0.9 : 0.8);

/**
 * Lo que se paga ADEMÁS del salario: los recargos de las horas ordinarias y el valor completo de las extras.
 * `fecha` es el día del turno (define el recargo festivo vigente).
 */
export function valorAdicional(h: Horas, salarioMes: number, fecha: string): number {
  const f = recargoFestivo(fecha);
  const factor: Record<keyof Horas, number> = {
    ordinaria: 0,
    nocturna: 0.35,
    festiva: f,
    festivaNocturna: f + 0.35,
    extraDiurna: 1.25,
    extraNocturna: 1.75,
    extraFestivaDiurna: 1.25 + f,
    extraFestivaNocturna: 1.75 + f,
  };
  const hora = salarioMes / HORAS_MES;
  return Math.round(CLASES.reduce((t, c) => t + (h[c.id] / 60) * hora * factor[c.id], 0));
}

/** Topes de ley: 2 horas extras al día y 12 a la semana. */
export function excesos(marcas: Marca[], horas: Map<string, Horas>): string[] {
  const d = new Map<string, number>();
  const s = new Map<string, number>();
  for (const m of marcas) {
    const x = extrasMin(horas.get(m.id) ?? vacias());
    const f = diaDe(m.entrada);
    d.set(f, (d.get(f) ?? 0) + x);
    s.set(lunesDe(f), (s.get(lunesDe(f)) ?? 0) + x);
  }
  const out: string[] = [];
  const dias = [...d.values()].filter((x) => x > 120).length;
  const semanas = [...s.values()].filter((x) => x > 720).length;
  if (dias) out.push(`Pasó de 2 horas extras en ${dias} ${dias === 1 ? 'día' : 'días'}`);
  if (semanas) out.push(`Pasó de 12 horas extras en ${semanas} ${semanas === 1 ? 'semana' : 'semanas'}`);
  return out;
}

/** 95 → «1 h 35 min»; 480 → «8 h». */
export function horasTxt(min: number): string {
  const m = Math.round(min);
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h && r ? `${h} h ${r} min` : h ? `${h} h` : `${r} min`;
}
