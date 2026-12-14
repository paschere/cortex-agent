import { docDigits, docParts, partyNameKey, taxIdDigits } from '../../facts/identity';
import { moneyText } from '../../ledger/shape';
import type { Finding, ReviewInvoice, ReviewMovement, ReviewPayable, Severity } from './types';

/**
 * LAS REGLAS DEL REVISOR. Todas puras: reciben arreglos planos ya leídos y
 * devuelven hallazgos. Cada una tiene sus umbrales como constantes para
 * poder afinarlos (o probarlos) sin tocar la lógica.
 */

// ---------------------------------------------------------------------------
// Umbrales
// ---------------------------------------------------------------------------

/** Una serie con menos documentos que esto no da para saber si hay saltos. */
export const GAP_MIN_SERIES_SIZE = 5;
/**
 * Un hueco más grande que esto no es un salto: es un cambio de resolución o de
 * prefijo (la DIAN autoriza rangos nuevos), no facturas perdidas.
 */
export const GAP_MAX_SIZE = 200;
/** Un salto de este tamaño o más ya es grave (media docena de facturas no se pierden por accidente). */
export const GAP_HIGH_SIZE = 20;
/** Un tercero con tantas facturas sin NIT ya es alta prioridad. */
export const MISSING_TAX_ID_HIGH_COUNT = 10;
/**
 * Días que se le da a un ingreso para que alguien lo asocie a su factura antes
 * de reclamarlo: el banco reporta primero y el contable concilia después.
 */
export const UNMATCHED_PAYMENT_MIN_DAYS = 15;
/** Pasado este tiempo sin asociar, la plata que entró ya es cosa seria. */
export const UNMATCHED_PAYMENT_HIGH_DAYS = 60;
/** Factura abierta de más de esto: probable cartera incobrable o saldo que nadie limpió. */
export const STALE_OPEN_DAYS = 360;
/** Más de dos años abierta: ya casi seguro es incobrable o error. */
export const STALE_OPEN_HIGH_DAYS = 720;
/** Diferencia de pesos que se perdona al comparar saldo y total (redondeos). */
export const BALANCE_TOLERANCE = 0.5;
/**
 * Las categorías de ingreso que pueden ser pago de un cliente. Intereses o
 * rendimientos («otros_ingresos») no tienen factura y no son un problema.
 */
export const CLIENT_PAYMENT_CATEGORIES: readonly (string | null)[] = [null, 'ventas'];

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

const cur = (c: string | null | undefined) => (c || 'COP').toUpperCase();

function cleanLabel(raw: string | null | undefined, fallback: string): string {
  const t = (raw ?? '').replace(/\s+/g, ' ').trim();
  return t || fallback;
}

/** La llave de un tercero: id si lo hay, si no NIT sin DV, si no nombre. */
function partyKey(inv: ReviewInvoice): string {
  if (inv.clientId) return `c:${inv.clientId}`;
  const nit = taxIdDigits(inv.taxId);
  if (nit) return `n:${nit}`;
  return `m:${partyNameKey(inv.name) || 'sin-nombre'}`;
}

// ---------------------------------------------------------------------------
// a. Saltos de consecutivo
// ---------------------------------------------------------------------------

/**
 * Faltan facturas en el medio de una numeración. La serie es el prefijo de
 * letras MÁS los grupos de dígitos que no son el último («FV-2-» de «FV-2-104»);
 * el consecutivo es el último grupo. Por eso «FV-1-68» y «FV-16-8» son series
 * distintas. Las anuladas cuentan como presentes: una factura anulada ocupó su
 * número, no se «perdió».
 */
export function consecutiveGaps(invoices: readonly ReviewInvoice[]): Finding[] {
  interface Series {
    system: string;
    letters: string;
    serie: string[];
    numbers: Set<number>;
  }
  const bySeries = new Map<string, Series>();
  for (const inv of invoices) {
    const { letters, numbers } = docParts(inv.docNumber);
    const last = numbers[numbers.length - 1];
    if (last === undefined || last.length > 15) continue;
    const n = Number(last);
    if (!Number.isSafeInteger(n)) continue;
    const serie = numbers.slice(0, -1);
    const id = `${inv.sourceSystem}|${letters}|${serie.join('-')}`;
    let s = bySeries.get(id);
    if (!s) {
      s = { system: inv.sourceSystem, letters, serie, numbers: new Set() };
      bySeries.set(id, s);
    }
    s.numbers.add(n);
  }

  const out: Finding[] = [];
  for (const s of bySeries.values()) {
    if (s.numbers.size < GAP_MIN_SERIES_SIZE) continue;
    const sorted = [...s.numbers].sort((a, b) => a - b);
    const label = (n: number) => [s.letters, ...s.serie, String(n)].filter(Boolean).join('-');
    const seriesLabel = [s.letters, ...s.serie].filter(Boolean).join('-') || 'sin prefijo';
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1] as number;
      const next = sorted[i] as number;
      const size = next - prev - 1;
      if (size < 1 || size > GAP_MAX_SIZE) continue;
      const from = prev + 1;
      const to = next - 1;
      const range = size === 1 ? label(from) : `${label(from)} a ${label(to)}`;
      const severity: Severity = size >= GAP_HIGH_SIZE ? 'alta' : 'media';
      out.push({
        rule: 'consecutive_gap',
        key: `gap:${s.system}:${s.letters}:${s.serie.join('-')}:${from}-${to}`,
        severity,
        title: size === 1 ? `Falta ${range}` : `Faltan ${range}`,
        detail: `En la serie ${seriesLabel} de ${s.system} hay ${size} ${
          size === 1 ? 'número' : 'números'
        } sin factura entre ${label(prev)} y ${label(next)}. Pueden ser facturas que no se sincronizaron, que se emitieron en otro programa o que se saltaron.`,
        subject: { kind: 'series', label: seriesLabel },
        suggestion: {
          text: `Revisa en ${s.system} si ${range} existen. Si no, anótalo como numeración no usada; si sí, vuelve a sincronizar.`,
          prompt: `Revisa si en ${s.system} existen las facturas ${range} (serie ${seriesLabel}) y por qué no están en Cortex.`,
        },
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// b. Terceros sin NIT
// ---------------------------------------------------------------------------

/** Terceros con facturas y sin NIT: sin NIT no hay cruce con la DIAN ni con el banco. */
export function partiesMissingTaxId(invoices: readonly ReviewInvoice[]): Finding[] {
  interface Group {
    name: string;
    currency: string;
    count: number;
    total: number;
    keyName: string;
  }
  const groups = new Map<string, Group>();
  for (const inv of invoices) {
    if (inv.annulled || taxIdDigits(inv.taxId)) continue;
    const keyName = partyNameKey(inv.name) || 'sin-nombre';
    const currency = cur(inv.currency);
    const id = `${keyName}|${currency}`;
    const g = groups.get(id) ?? {
      name: cleanLabel(inv.name, 'Tercero sin nombre'),
      currency,
      count: 0,
      total: 0,
      keyName,
    };
    g.count += 1;
    g.total += inv.total;
    groups.set(id, g);
  }
  return [...groups.values()].map((g) => ({
    rule: 'party_missing_tax_id' as const,
    key: `no-nit:${g.keyName}:${g.currency}`,
    severity: g.count >= MISSING_TAX_ID_HIGH_COUNT ? ('alta' as const) : ('media' as const),
    title: `${g.name} no tiene NIT`,
    detail: `${g.count} ${g.count === 1 ? 'factura' : 'facturas'} por ${moneyText(
      g.total,
      g.currency,
    )} a nombre de ${g.name} no traen NIT. Sin NIT no se puede cruzar con la DIAN, el banco ni unir con su ficha.`,
    amount: g.total,
    currency: g.currency,
    subject: { kind: 'party' as const, label: g.name },
    suggestion: {
      text: `Pídele el NIT a ${g.name} y regístralo en el programa contable.`,
      prompt: `Busca el NIT de ${g.name} (tiene ${g.count} facturas sin NIT) y dime cuál es para corregirlo.`,
    },
  }));
}

// ---------------------------------------------------------------------------
// c. Mismo NIT, nombres distintos
// ---------------------------------------------------------------------------

/**
 * El mismo NIT con nombres que no coinciden: o es un tercero duplicado (dos
 * fichas de la misma empresa) o alguien digitó mal el NIT de uno de ellos.
 */
export function sameTaxIdDifferentNames(invoices: readonly ReviewInvoice[]): Finding[] {
  const all = new Set<string>();
  for (const inv of invoices) {
    const d = taxIdDigits(inv.taxId);
    if (d) all.add(d);
  }
  // El NIT con DV pegado y sin él son el mismo (misma regla que sameTaxId).
  const canon = (d: string) => (d.length >= 7 && all.has(d.slice(0, -1)) ? d.slice(0, -1) : d);

  interface Group {
    names: Map<string, string>;
    total: number;
    count: number;
    currency: string;
  }
  const groups = new Map<string, Group>();
  for (const inv of invoices) {
    const d = taxIdDigits(inv.taxId);
    const nameKey = partyNameKey(inv.name);
    if (!d || !nameKey) continue;
    const id = canon(d);
    const g = groups.get(id) ?? {
      names: new Map(),
      total: 0,
      count: 0,
      currency: cur(inv.currency),
    };
    if (!g.names.has(nameKey)) g.names.set(nameKey, cleanLabel(inv.name, nameKey));
    if (!inv.annulled) {
      g.total += inv.total;
      g.count += 1;
    }
    groups.set(id, g);
  }

  const out: Finding[] = [];
  for (const [nit, g] of groups) {
    if (g.names.size < 2) continue;
    const keys = [...g.names.keys()].sort();
    // Uno contenido en el otro («Coltrans» / «Coltrans Carga») es lo más probable que sea la misma.
    const nested = keys.every((k) =>
      keys.some((o) => o !== k && (o.startsWith(k) || k.startsWith(o))),
    );
    const names = keys.map((k) => g.names.get(k) as string);
    out.push({
      rule: 'tax_id_name_mismatch',
      key: `nit-names:${nit}:${keys.join('+')}`,
      severity: nested ? 'baja' : 'media',
      title: `El NIT ${nit} aparece con ${names.length} nombres`,
      detail: `${names.join(' / ')} comparten el NIT ${nit}. Puede ser el mismo tercero escrito distinto (conviene unirlos) o un NIT mal digitado en alguno.`,
      amount: g.total || undefined,
      currency: g.total ? g.currency : undefined,
      subject: { kind: 'party', id: nit, label: names.join(' / ') },
      suggestion: {
        text: 'Confirma cuál es el nombre correcto del NIT y unifica los terceros; si el NIT está mal en uno, corrígelo.',
        prompt: `El NIT ${nit} aparece con los nombres ${names.join(' y ')}. Revisa si son el mismo tercero y propón cómo unirlos.`,
      },
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// d. Plata que entró sin factura
// ---------------------------------------------------------------------------

/**
 * Ingresos liquidados que no nombran ninguna factura y no dicen quién pagó
 * (sin NIT): plata que entró y no se sabe de qué factura es. Un ingreso con
 * NIT sí se puede rastrear al cliente, así que no entra aquí.
 */
export function paymentsWithoutInvoice(
  movements: readonly ReviewMovement[],
  today: string,
): Finding[] {
  const out: Finding[] = [];
  for (const m of movements) {
    if (m.kind !== 'income' || m.status !== 'settled') continue;
    if (m.duplicateOf || m.excludedReason) continue;
    if (!CLIENT_PAYMENT_CATEGORIES.includes(m.category)) continue;
    const doc = docParts(m.docNumber);
    if (doc.letters || doc.numbers.length) continue;
    if (taxIdDigits(m.counterpartyTaxId)) continue;
    const age = daysBetween(m.date, today);
    if (age < UNMATCHED_PAYMENT_MIN_DAYS) continue;
    const c = cur(m.currency);
    const who = m.counterpartyName?.trim();
    out.push({
      rule: 'payment_without_invoice',
      key: `unmatched-payment:${m.id}`,
      severity: age >= UNMATCHED_PAYMENT_HIGH_DAYS ? 'alta' : 'media',
      title: `Entraron ${moneyText(m.amount, c)} sin factura asociada`,
      detail: `El ${m.date.slice(0, 10)} entraron ${moneyText(m.amount, c)}${
        who ? ` de ${who}` : ''
      } («${cleanLabel(m.description, 'sin descripción')}») y no nombran ninguna factura ni traen NIT. Hace ${age} días.`,
      amount: m.amount,
      currency: c,
      subject: {
        kind: 'movement',
        id: m.id,
        label: cleanLabel(m.description, 'Ingreso sin descripción'),
      },
      suggestion: {
        text: 'Identifica quién pagó y a qué factura corresponde, y asócialo; si no es de una factura, categorízalo.',
        prompt: `Busca a qué factura corresponde el ingreso de ${moneyText(m.amount, c)} del ${m.date.slice(0, 10)} («${cleanLabel(m.description, 'sin descripción')}») y propón asociarlo.`,
      },
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// e. Abiertas sin vencimiento
// ---------------------------------------------------------------------------

/** Una factura con saldo y sin vencimiento nunca sale en «vencidas»: no se cobra. */
export function invoicesWithoutDueDate(invoices: readonly ReviewInvoice[]): Finding[] {
  const out: Finding[] = [];
  for (const inv of invoices) {
    if (inv.annulled || !(inv.balance > 0) || inv.dueOn) continue;
    const c = cur(inv.currency);
    const doc = cleanLabel(inv.docNumber, 'sin número');
    const who = cleanLabel(inv.name, 'un tercero sin nombre');
    out.push({
      rule: 'invoice_no_due_date',
      key: `no-due:${inv.id}`,
      severity: 'baja',
      title: `${doc} no tiene fecha de vencimiento`,
      detail: `La factura ${doc} de ${who} tiene un saldo de ${moneyText(inv.balance, c)} y ningún vencimiento, así que nunca aparecerá como vencida ni entra bien a la proyección de caja.`,
      amount: inv.balance,
      currency: c,
      subject: { kind: 'invoice', id: inv.id, label: doc },
      suggestion: {
        text: `Pon la fecha de vencimiento de ${doc} según el plazo pactado con ${who}.`,
        prompt: `La factura ${doc} de ${who} está abierta y sin vencimiento. Dime el plazo que suele tener este cliente y propón la fecha.`,
      },
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// f. Cartera vieja
// ---------------------------------------------------------------------------

/**
 * Facturas abiertas de más de un año. Se agrupan por tercero (una persona
 * decide por cliente, no factura por factura) y el hallazgo trae el total.
 */
export function staleOpenInvoices(invoices: readonly ReviewInvoice[], today: string): Finding[] {
  interface Group {
    name: string;
    currency: string;
    id: string;
    count: number;
    total: number;
    oldestDays: number;
    oldestDoc: string;
  }
  const groups = new Map<string, Group>();
  for (const inv of invoices) {
    if (inv.annulled || !(inv.balance > 0) || !inv.issuedOn) continue;
    const age = daysBetween(inv.issuedOn, today);
    if (age <= STALE_OPEN_DAYS) continue;
    const c = cur(inv.currency);
    const key = `${partyKey(inv)}|${c}`;
    const g = groups.get(key) ?? {
      name: cleanLabel(inv.name, 'Tercero sin nombre'),
      currency: c,
      id: partyKey(inv),
      count: 0,
      total: 0,
      oldestDays: 0,
      oldestDoc: '',
    };
    g.count += 1;
    g.total += inv.balance;
    if (age > g.oldestDays) {
      g.oldestDays = age;
      g.oldestDoc = cleanLabel(inv.docNumber, 'sin número');
    }
    groups.set(key, g);
  }
  return [...groups.entries()].map(([key, g]) => ({
    rule: 'stale_open_invoice' as const,
    key: `stale:${key}`,
    severity: g.oldestDays > STALE_OPEN_HIGH_DAYS ? ('alta' as const) : ('media' as const),
    title: `${g.name} debe ${moneyText(g.total, g.currency)} de hace más de un año`,
    detail: `${g.count} ${g.count === 1 ? 'factura abierta' : 'facturas abiertas'} de ${g.name} suman ${moneyText(
      g.total,
      g.currency,
    )}; la más vieja es ${g.oldestDoc} (hace ${g.oldestDays} días). Probablemente es cartera incobrable o un saldo que nadie limpió.`,
    amount: g.total,
    currency: g.currency,
    subject: { kind: 'party' as const, id: g.id, label: g.name },
    suggestion: {
      text: `Cobra o castiga: confirma con ${g.name} si el saldo sigue vigente y, si no, ajústalo o provisiónalo.`,
      prompt: `Revisa la cartera vieja de ${g.name} (${moneyText(g.total, g.currency)}, ${g.count} facturas) y dime si hay pagos sin asociar o si toca cobrar o castigar.`,
    },
  }));
}

// ---------------------------------------------------------------------------
// g. Saldos que no cuadran
// ---------------------------------------------------------------------------

/**
 * Saldo negativo, o mayor que el total de la factura: o el dato está dañado
 * o una nota crédito / un pago se aplicó mal. (Una nota crédito con total
 * negativo puede tener saldo negativo: eso es normal y no se marca.)
 */
export function negativeOrOverBalance(invoices: readonly ReviewInvoice[]): Finding[] {
  const out: Finding[] = [];
  for (const inv of invoices) {
    if (inv.annulled) continue;
    const negative = inv.total >= 0 && inv.balance < -BALANCE_TOLERANCE;
    const over = inv.balance > inv.total + BALANCE_TOLERANCE;
    if (!negative && !over) continue;
    const c = cur(inv.currency);
    const doc = cleanLabel(inv.docNumber, 'sin número');
    const who = cleanLabel(inv.name, 'un tercero sin nombre');
    out.push({
      rule: 'balance_inconsistent',
      key: `balance:${inv.id}`,
      severity: 'alta',
      title: negative ? `${doc} tiene saldo negativo` : `${doc} debe más de lo que vale`,
      detail: negative
        ? `La factura ${doc} de ${who} vale ${moneyText(inv.total, c)} y su saldo es ${moneyText(inv.balance, c)}: se aplicó más plata de la que costaba.`
        : `La factura ${doc} de ${who} vale ${moneyText(inv.total, c)} pero su saldo es ${moneyText(inv.balance, c)}: debe más de lo que se facturó.`,
      amount: Math.abs(negative ? inv.balance : inv.balance - inv.total),
      currency: c,
      subject: { kind: 'invoice', id: inv.id, label: doc },
      suggestion: {
        text: `Revisa los pagos y notas crédito aplicados a ${doc} en el programa contable y corrige el saldo.`,
        prompt: `La factura ${doc} de ${who} tiene saldo ${moneyText(inv.balance, c)} con total ${moneyText(inv.total, c)}. Revisa qué pagos o notas crédito la afectan y dime qué está mal.`,
      },
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// h. Facturas de proveedor repetidas
// ---------------------------------------------------------------------------

/** Un grupo más grande que esto es un número genérico («1») o un cobro fijo: no se compara. */
export const PAYABLE_REPEAT_MAX_GROUP = 12;
/** Mismo proveedor, día y valor con otro número: sólo vale la pena desde este monto. */
export const PAYABLE_REPEAT_MIN_AMOUNT = 100_000;

const PAYABLE_SOURCE: Record<string, string> = {
  correo: 'el correo',
  documento: 'un documento leído',
  contable: 'el programa contable',
  manual: 'registro a mano',
  chat: 'el chat',
};

function supplierKeys(p: ReviewPayable): { taxId: string | null; name: string } {
  return { taxId: taxIdDigits(p.supplierTaxId), name: partyNameKey(p.supplierName) };
}

/** ¿Es el mismo proveedor? Con los dos NIT manda el NIT; si falta alguno, el nombre. */
function sameSupplier(a: ReviewPayable, b: ReviewPayable): boolean {
  const x = supplierKeys(a);
  const y = supplierKeys(b);
  if (x.taxId && y.taxId) return x.taxId === y.taxId;
  return x.name !== '' && x.name === y.name;
}

/**
 * La misma factura de un proveedor registrada dos veces: el riesgo es pagarla
 * dos veces. Dos señales:
 *   · mismo proveedor y mismo número (los dígitos), que la llave única no
 *     atrapó porque a una le falta el NIT o el número llegó escrito distinto;
 *   · mismo proveedor, mismo día y mismo valor con números distintos.
 * Una ya pagada cuenta: es justo cuando más duele pagar la otra.
 */
export function repeatedPayables(payables: readonly ReviewPayable[]): Finding[] {
  const out: Finding[] = [];
  const seen = new Set<string>();
  const push = (a: ReviewPayable, b: ReviewPayable, sameNumber: boolean) => {
    const [first, second] = a.id < b.id ? [a, b] : [b, a];
    const key = `payable_repeat:${first.id}:${second.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    const c = cur(first.currency);
    const who = cleanLabel(first.supplierName ?? second.supplierName, 'un proveedor sin nombre');
    const docA = cleanLabel(first.docNumber, 'sin número');
    const docB = cleanLabel(second.docNumber, 'sin número');
    const paid = [first, second].filter((p) => p.status === 'pagada').length;
    const amount = Math.min(first.total, second.total);
    const from = (p: ReviewPayable) => PAYABLE_SOURCE[p.source] ?? p.source;
    const state =
      paid === 2
        ? 'Las dos figuran pagadas: si es la misma, se pagó dos veces.'
        : paid === 1
          ? 'Una ya está pagada y la otra sigue pendiente: ojo con pagarla de nuevo.'
          : 'Las dos están pendientes de pago.';
    out.push({
      rule: 'payable_repeated',
      key,
      severity: sameNumber || paid > 0 ? 'alta' : 'media',
      title: sameNumber
        ? `La factura ${docA} de ${who} está dos veces en Por pagar`
        : `Dos facturas iguales de ${who} el mismo día`,
      detail: sameNumber
        ? `${docA} (llegó por ${from(first)}) y ${docB} (por ${from(second)}) son de ${who} y tienen el mismo número, por ${moneyText(first.total, c)} y ${moneyText(second.total, cur(second.currency))}. ${state}`
        : `${docA} y ${docB} son de ${who}, del ${first.issuedOn ?? 'mismo día'} y por ${moneyText(first.total, c)} cada una, con números distintos. ${state}`,
      amount,
      currency: c,
      subject: { kind: 'invoice', id: first.id, label: docA },
      suggestion: {
        text:
          paid === 2
            ? `Confirma con ${who} si son dos facturas; si es una sola, pide el reembolso o un saldo a favor.`
            : 'Si es la misma factura, rechaza una en Por pagar para no pagarla dos veces; si son dos, márcalo «no es problema».',
        prompt: `Revisa las facturas de proveedor ${docA} y ${docB} de ${who} en Por pagar: dime si son la misma y cuál debería rechazar.`,
      },
    });
  };

  const byNumber = new Map<string, ReviewPayable[]>();
  const byDayAmount = new Map<string, ReviewPayable[]>();
  for (const p of payables) {
    if (p.status === 'rechazada' || !(p.total > 0)) continue;
    const digits = docDigits(p.docNumber);
    if (digits) byNumber.set(digits, [...(byNumber.get(digits) ?? []), p]);
    if (p.issuedOn && p.total >= PAYABLE_REPEAT_MIN_AMOUNT) {
      const k = `${p.issuedOn}|${cur(p.currency)}|${p.total.toFixed(2)}`;
      byDayAmount.set(k, [...(byDayAmount.get(k) ?? []), p]);
    }
  }
  const pairs = (groups: Iterable<ReviewPayable[]>, sameNumber: boolean) => {
    for (const group of groups) {
      if (group.length < 2 || group.length > PAYABLE_REPEAT_MAX_GROUP) continue;
      for (let i = 0; i < group.length; i += 1)
        for (let j = i + 1; j < group.length; j += 1) {
          const a = group[i] as ReviewPayable;
          const b = group[j] as ReviewPayable;
          if (!sameSupplier(a, b)) continue;
          // Mismo número: los valores pueden diferir un poco (una leyó el IVA aparte),
          // pero no ser otra cosa. Mismo día y valor: los números tienen que diferir.
          if (sameNumber) {
            const big = Math.max(a.total, b.total);
            if (Math.abs(a.total - b.total) > big * 0.25) continue;
          } else if (docDigits(a.docNumber) && docDigits(a.docNumber) === docDigits(b.docNumber))
            continue;
          push(a, b, sameNumber);
        }
    }
  };
  pairs(byNumber.values(), true);
  pairs(byDayAmount.values(), false);
  return out;
}
