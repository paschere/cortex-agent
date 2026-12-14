/**
 * UN HECHO, UNA REGLA DE IDENTIDAD.
 *
 * La misma factura llega por el programa contable, por el XML de la DIAN, por
 * una hoja y por el banco. Hasta aquí cada módulo decidía por su cuenta si dos
 * registros eran el mismo (cartera, libro, hojas y por pagar tenían cada uno su
 * llave de número y su «misma parte»), así que un hecho podía contar una vez en
 * una pantalla y dos en otra. Este archivo es la ÚNICA comparación: puro, sin
 * base de datos, y con tres respuestas en vez de dos.
 *
 *   same       es el mismo hecho → cuenta una vez.
 *   different  son dos hechos → cuentan los dos.
 *   review     se parecen demasiado para ignorarlo y no lo suficiente para
 *              unirlos solos → cuentan los dos y van a la cola de revisión.
 *
 * Un `same` puede ser `weak`: se une (sumar doble es el error más caro), pero
 * queda a la vista para que una persona lo separe si no era.
 *
 * Las llaves que ya están guardadas (`link_key` del libro, `dedupe_key` de por
 * pagar) NO cambian de formato: esto decide en memoria, encima de ellas.
 */

// ---------------------------------------------------------------------------
// Número de documento
// ---------------------------------------------------------------------------

/** «FV-2-22», «fv 2 22» y «FV2-22» → «FV222». La llave compacta de siempre. */
export function docCompact(raw: string | null | undefined): string {
  return (raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export interface DocParts {
  /** Las letras, juntas: el prefijo de la resolución («FV», «FE», «SETT»). */
  letters: string;
  /** Los grupos de dígitos, en orden, sin ceros a la izquierda. */
  numbers: string[];
}

export function docParts(raw: string | null | undefined): DocParts {
  const tokens = (raw ?? '').toUpperCase().match(/[A-Z]+|\d+/g) ?? [];
  const letters: string[] = [];
  const numbers: string[] = [];
  for (const t of tokens) {
    if (/^\d+$/.test(t)) numbers.push(t.replace(/^0+(?=\d)/, ''));
    else letters.push(t);
  }
  return { letters: letters.join(''), numbers };
}

/**
 * Sólo los dígitos, sin ceros a la izquierda de cada grupo: lo que comparten
 * «1001», «FV1001», «FV-1-68» y «FV-16-8». Sirve para agrupar candidatos, no
 * para decidir.
 */
export function docDigits(raw: string | null | undefined): string {
  return docParts(raw).numbers.join('');
}

export type DocMatch = 'same' | 'different' | 'unsure';

/**
 * ¿El mismo número de documento?
 *
 *   · Mismas letras y mismos grupos de dígitos → same («FE-0012» = «fe 12»).
 *   · Mismas letras y mismos dígitos pero uno viene pegado («FV222» contra
 *     «FV-2-22») → same: no hay forma de saber dónde partía, y es el caso común.
 *   · Mismas letras, mismos dígitos, partidos DISTINTO en los dos lados
 *     («FV-1-68» contra «FV-16-8») → unsure: la llave compacta los confundía.
 *   · Un lado sin prefijo («1001» contra «FV-1001») → unsure.
 *   · Lo demás → different.
 */
export function compareDocNumbers(
  a: string | null | undefined,
  b: string | null | undefined,
): DocMatch {
  const pa = docParts(a);
  const pb = docParts(b);
  if (!pa.numbers.length && !pa.letters) return 'different';
  if (!pb.numbers.length && !pb.letters) return 'different';
  const da = pa.numbers.join('');
  const db = pb.numbers.join('');
  if (pa.letters !== pb.letters) {
    if ((pa.letters === '' || pb.letters === '') && da !== '' && da === db) return 'unsure';
    return 'different';
  }
  if (da !== db) return 'different';
  if (pa.numbers.length === pb.numbers.length) {
    return pa.numbers.every((n, i) => n === pb.numbers[i]) ? 'same' : 'unsure';
  }
  if (pa.numbers.length <= 1 || pb.numbers.length <= 1) return 'same';
  return 'unsure';
}

// ---------------------------------------------------------------------------
// Tercero
// ---------------------------------------------------------------------------

/** Dígitos del NIT o la cédula. Si viene «900.123.456-7», el DV se quita. */
export function taxIdDigits(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.trim();
  const dash = t.match(/^([\d.\s]+)-\s*\d$/);
  const digits = (dash ? (dash[1] as string) : t).replace(/\D/g, '');
  return digits.length >= 3 && digits.length <= 20 ? digits : null;
}

/** Mismo NIT, con o sin el dígito de verificación pegado al final. */
export function sameTaxId(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = taxIdDigits(a);
  const y = taxIdDigits(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return long.length === short.length + 1 && long.startsWith(short) && short.length >= 6;
}

const COMPANY_SUFFIX = new Set([
  'sas',
  's',
  'a',
  'sa',
  'ltda',
  'limitada',
  'eu',
  'cia',
  'y',
  'bic',
  'inc',
  'ltd',
  'llc',
]);

/** El nombre para comparar: sin tildes, sin signos, sin «S.A.S.» ni «Ltda». */
export function partyNameKey(raw: string | null | undefined): string {
  const words = (raw ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  while (words.length > 1 && COMPANY_SUFFIX.has(words[words.length - 1] as string)) words.pop();
  return words.join('');
}

export interface PartyRef {
  /** El id del cliente o proveedor en Cortex, si ya está resuelto. */
  id?: string | null;
  taxId?: string | null;
  name?: string | null;
}

/**
 *   same     coinciden por id, por NIT o por nombre.
 *   different  los dos traen id o NIT y no coinciden.
 *   unclear  sólo hay nombres y no coinciden: «Coltrans» y «Coltrans Carga»
 *            pueden ser o no la misma empresa.
 *   unknown  a un lado le falta el dato para comparar.
 */
export type PartyMatch = 'same' | 'different' | 'unclear' | 'unknown';

export function compareParties(a: PartyRef, b: PartyRef): PartyMatch {
  if (a.id && b.id) {
    if (a.id === b.id) return 'same';
    // Dos fichas distintas con el mismo NIT son la misma empresa sin unir.
    return sameTaxId(a.taxId, b.taxId) ? 'same' : 'different';
  }
  const ta = taxIdDigits(a.taxId);
  const tb = taxIdDigits(b.taxId);
  if (ta && tb) return sameTaxId(ta, tb) ? 'same' : 'different';
  const na = partyNameKey(a.name);
  const nb = partyNameKey(b.name);
  if (!na || !nb) return 'unknown';
  if (na === nb) return 'same';
  return 'unclear';
}

// ---------------------------------------------------------------------------
// El veredicto sobre dos facturas
// ---------------------------------------------------------------------------

export interface InvoiceFact {
  cufe?: string | null;
  docNumber: string | null;
  party: PartyRef;
  currency?: string | null;
  total?: number | null;
}

export type FactReason =
  /** El mismo CUFE: la DIAN dice que es el mismo documento. */
  | 'cufe'
  /** Mismo número y mismo tercero. */
  | 'numero_y_tercero'
  /** Mismo número; a un lado le falta el tercero para confirmar. */
  | 'numero_sin_tercero'
  /** Mismo número y los nombres del tercero no coinciden. */
  | 'numero_igual_nombre_distinto'
  /** Números que se confunden («FV-1-68» / «FV-16-8», «1001» / «FV-1001»), mismo tercero y mismo valor. */
  | 'numero_parecido_mismo_valor'
  /** Números que se confunden, mismo tercero, valor distinto o desconocido. */
  | 'numero_parecido'
  | 'cufe_distinto'
  | 'moneda_distinta'
  | 'numero_distinto'
  | 'tercero_distinto';

export interface FactVerdict {
  match: 'same' | 'different' | 'review';
  /** Sólo importa en `same`: un `weak` se une pero queda a la vista. */
  strength: 'strong' | 'weak';
  reason: FactReason;
}

const MONEY_TOLERANCE = 0.5;

function sameMoney(a: number | null | undefined, b: number | null | undefined): boolean | null {
  if (a == null || b == null) return null;
  return Math.abs(a - b) <= MONEY_TOLERANCE;
}

const verdict = (
  match: FactVerdict['match'],
  reason: FactReason,
  strength: FactVerdict['strength'] = 'strong',
): FactVerdict => ({ match, reason, strength });

export function compareInvoices(a: InvoiceFact, b: InvoiceFact): FactVerdict {
  const ca = (a.cufe ?? '').trim().toLowerCase();
  const cb = (b.cufe ?? '').trim().toLowerCase();
  if (ca && cb) return ca === cb ? verdict('same', 'cufe') : verdict('different', 'cufe_distinto');

  // La misma factura en otra moneda es otra cosa.
  if (a.currency && b.currency && a.currency !== b.currency)
    return verdict('different', 'moneda_distinta');

  const doc = compareDocNumbers(a.docNumber, b.docNumber);
  if (doc === 'different') return verdict('different', 'numero_distinto');

  const party = compareParties(a.party, b.party);
  if (party === 'different') return verdict('different', 'tercero_distinto');

  if (doc === 'same') {
    if (party === 'same') return verdict('same', 'numero_y_tercero');
    if (party === 'unknown') return verdict('same', 'numero_sin_tercero', 'weak');
    return verdict('review', 'numero_igual_nombre_distinto');
  }

  // doc === 'unsure': sólo vale la pena mirarlo si el tercero es el mismo.
  if (party !== 'same') return verdict('different', 'numero_distinto');
  return sameMoney(a.total, b.total) === true
    ? verdict('same', 'numero_parecido_mismo_valor', 'weak')
    : verdict('review', 'numero_parecido');
}

// ---------------------------------------------------------------------------
// Lo que una persona ya decidió
// ---------------------------------------------------------------------------

export interface RecordRef {
  /** La tabla de donde sale: 'accounting_invoices', 'document_extractions', 'ledger_movements'… */
  table: string;
  id: string;
}

/** La llave de un par, igual sin importar el orden. */
export function pairKey(a: RecordRef, b: RecordRef): string {
  const x = `${a.table}:${a.id}`;
  const y = `${b.table}:${b.id}`;
  return x < y ? `${x}|${y}` : `${y}|${x}`;
}

/** Par → lo que dijo una persona. Lo que no está, lo decide la regla. */
export type Decisions = ReadonlyMap<string, 'same' | 'different'>;

export const NO_DECISIONS: Decisions = new Map();

/** El veredicto final de un par: manda la persona, y si no dijo nada, la regla. */
export function decideInvoices(
  a: InvoiceFact & { ref?: RecordRef | null },
  b: InvoiceFact & { ref?: RecordRef | null },
  decisions: Decisions = NO_DECISIONS,
): FactVerdict & { decided: boolean } {
  const rule = compareInvoices(a, b);
  if (a.ref && b.ref) {
    const said = decisions.get(pairKey(a.ref, b.ref));
    if (said) return { match: said, strength: 'strong', reason: rule.reason, decided: true };
  }
  return { ...rule, decided: false };
}

export const REASON_TEXT: Record<FactReason, string> = {
  cufe: 'Tienen el mismo CUFE de la DIAN.',
  numero_y_tercero: 'Mismo número y mismo tercero.',
  numero_sin_tercero: 'Mismo número, pero a una de las dos le falta el NIT para confirmarlo.',
  numero_igual_nombre_distinto: 'Mismo número, pero el nombre del tercero no coincide.',
  numero_parecido_mismo_valor:
    'Los números se escriben distinto, pero son del mismo tercero y valen lo mismo.',
  numero_parecido: 'Los números se confunden entre sí y son del mismo tercero.',
  cufe_distinto: 'Tienen CUFE distinto.',
  moneda_distinta: 'Están en monedas distintas.',
  numero_distinto: 'Son números distintos.',
  tercero_distinto: 'Son de terceros distintos.',
};
