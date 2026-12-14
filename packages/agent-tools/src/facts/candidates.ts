import {
  type Decisions,
  type FactReason,
  type InvoiceFact,
  NO_DECISIONS,
  type RecordRef,
  compareDocNumbers,
  compareInvoices,
  docDigits,
  pairKey,
} from './identity';

/**
 * QUÉ PARES MERECEN QUE UNA PERSONA LOS MIRE. Puro.
 *
 * Entra todo lo que las fuentes traen de un mismo lado (facturas por cobrar,
 * o facturas por pagar), cada registro con de dónde salió. Sale la lista de
 * pares que la regla de identidad no resolvió con certeza:
 *
 *   · `review`     → hoy cuentan los dos (`autoMerged: false`).
 *   · `same` débil → hoy cuentan una vez (`autoMerged: true`), y se muestra
 *                    para que alguien lo confirme o lo separe.
 *
 * Los `same` fuertes y los `different` no generan nada, y un par que una
 * persona ya decidió tampoco vuelve.
 */

export interface SourceRecord extends InvoiceFact {
  ref: RecordRef;
  /** El sistema dentro de la tabla: 'siigo', 'alegra'… Dos del MISMO sistema no se comparan. */
  system: string;
  /** Cómo se le dice a esa fuente en pantalla: «Siigo», «Documento leído». */
  origin: string;
  partyName: string | null;
  date: string | null;
}

export interface ReviewSide {
  table: string;
  id: string;
  origin: string;
  number: string | null;
  party: string | null;
  taxId: string | null;
  total: number | null;
  currency: string | null;
  date: string | null;
}

export interface Candidate {
  domain: 'invoice' | 'movement';
  pairKey: string;
  left: ReviewSide;
  right: ReviewSide;
  reason: FactReason | MovementReason;
  autoMerged: boolean;
}

/** Los motivos que sólo existen en el libro de plata. */
export type MovementReason =
  /** Un movimiento con dos o más gemelos posibles en otra fuente: no se eligió ninguno. */
  | 'varios_gemelos'
  /** Unidos por valor, fecha y un nombre que aparece en el otro, sin NIT que lo confirme. */
  | 'gemelo_por_nombre';

export function sideOf(r: SourceRecord): ReviewSide {
  return {
    table: r.ref.table,
    id: r.ref.id,
    origin: r.origin,
    number: r.docNumber,
    party: r.partyName ?? r.party.name ?? null,
    taxId: r.party.taxId ?? null,
    total: r.total ?? null,
    currency: r.currency ?? null,
    date: r.date,
  };
}

/** Un grupo con más registros que esto no se compara par a par: sería un número genérico («1»). */
const MAX_BUCKET = 40;

export function findInvoiceCandidates(
  records: readonly SourceRecord[],
  decisions: Decisions = NO_DECISIONS,
): Candidate[] {
  const buckets = new Map<string, SourceRecord[]>();
  for (const r of records) {
    const key = docDigits(r.docNumber);
    if (!key) continue;
    const list = buckets.get(key) ?? [];
    list.push(r);
    buckets.set(key, list);
  }
  const out: Candidate[] = [];
  for (const group of buckets.values()) {
    if (group.length < 2 || group.length > MAX_BUCKET) continue;
    for (let i = 0; i < group.length; i += 1) {
      for (let j = i + 1; j < group.length; j += 1) {
        const a = group[i] as SourceRecord;
        const b = group[j] as SourceRecord;
        if (sameSource(a, b)) continue;
        const key = pairKey(a.ref, b.ref);
        if (decisions.has(key)) continue;
        const v = compareInvoices(a, b);
        if (v.match === 'different') continue;
        if (v.match === 'same' && v.strength === 'strong') continue;
        out.push({
          domain: 'invoice',
          pairKey: key,
          left: sideOf(a),
          right: sideOf(b),
          reason: v.reason,
          autoMerged: v.match === 'same',
        });
      }
    }
  }
  return out;
}

/** El mismo programa contable numera sin repetir: dos de sus facturas nunca son «la misma». */
export function sameSource(
  a: Pick<SourceRecord, 'ref' | 'system'>,
  b: Pick<SourceRecord, 'ref' | 'system'>,
): boolean {
  return a.ref.table === b.ref.table && a.system === b.system;
}

/**
 * ¿`b` repite a `a`? Lo que usan las cifras para no sumar doble. Dos registros
 * del mismo sistema sólo se repiten si el número es EXACTAMENTE el mismo (la
 * misma factura traída dos veces); entre sistemas distintos decide la regla, y
 * por encima de todo lo que dijo una persona.
 */
export function isRepeat(
  a: InvoiceFact & { ref?: RecordRef | null; system?: string | null },
  b: InvoiceFact & { ref?: RecordRef | null; system?: string | null },
  decisions: Decisions = NO_DECISIONS,
): boolean {
  if (a.ref && b.ref) {
    const said = decisions.get(pairKey(a.ref, b.ref));
    if (said) return said === 'same';
  }
  const v = compareInvoices(a, b);
  if (v.match !== 'same') return false;
  if (
    a.system &&
    b.system &&
    a.system === b.system &&
    a.ref?.table === b.ref?.table &&
    compareDocNumbers(a.docNumber, b.docNumber) !== 'same'
  )
    return false;
  return true;
}
