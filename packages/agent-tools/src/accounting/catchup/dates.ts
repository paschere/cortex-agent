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

/** «noviembre» (o «noviembre de 2025» si no es del año de `today`). */
export function monthWord(period: string, today: string): string {
  const name = MONTHS[Number(period.slice(5, 7)) - 1] ?? period;
  return period.slice(0, 4) === today.slice(0, 4) ? name : `${name} de ${period.slice(0, 4)}`;
}

/** «30 de noviembre» (con el año si no es el actual). */
export function dayWord(day: string, today: string): string {
  const name = MONTHS[Number(day.slice(5, 7)) - 1] ?? day;
  const base = `${Number(day.slice(8, 10))} de ${name}`;
  return day.slice(0, 4) === today.slice(0, 4) ? base : `${base} de ${day.slice(0, 4)}`;
}

export function monthEnd(period: string): string {
  const y = Number(period.slice(0, 4));
  const m = Number(period.slice(5, 7));
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
}

export function cop(n: number): string {
  return `$ ${Math.round(n).toLocaleString('es-CO')}`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('es-CO')} ${n === 1 ? one : many}`;
}
