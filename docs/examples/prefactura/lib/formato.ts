const N0 = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
const N1 = new Intl.NumberFormat('es-CO', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const N2 = new Intl.NumberFormat('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export const entero = (n: number | null | undefined): string =>
  n === null || n === undefined ? '—' : N0.format(n);
/** Pesos completos, sin abreviar: «$ 4.812.300». */
export const cop = (n: number | null | undefined): string =>
  n === null || n === undefined
    ? '—'
    : `${Math.round(n) < 0 ? '−' : ''}$ ${N0.format(Math.abs(Math.round(n)))}`;
export const usd = (n: number | null | undefined): string =>
  n === null || n === undefined ? '—' : `USD ${N2.format(n)}`;
export const kg = (n: number | null | undefined): string =>
  n === null || n === undefined ? '—' : N1.format(n);
export const tarifaTxt = (n: number | null | undefined): string =>
  n === null || n === undefined ? '—' : N2.format(n);
export const trmTxt = (n: number | null | undefined): string =>
  n === null || n === undefined ? '—' : N2.format(n);

/** «12 dic» (y el año si no es el actual). */
export function dia(iso: string, hoy = new Date()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso || '—';
  const base = `${Number(m[3])} ${MESES[Number(m[2]) - 1]}`;
  return Number(m[1]) === hoy.getFullYear() ? base : `${base} ${m[1]}`;
}

export const hoyIso = (): string => {
  const d = new Date(Date.now() - 5 * 3600_000);
  return d.toISOString().slice(0, 10);
};
