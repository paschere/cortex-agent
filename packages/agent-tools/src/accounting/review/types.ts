/**
 * EL REVISOR CONTABLE: LA FORMA DE UN HALLAZGO.
 *
 * El revisor corre reglas deterministas sobre lo que ya está en la base y
 * devuelve cosas que una persona debería mirar, cada una con una sugerencia
 * lista para actuar. Nada aquí escribe ni decide por nadie: señala.
 */

export type RuleId =
  | 'consecutive_gap'
  | 'party_missing_tax_id'
  | 'tax_id_name_mismatch'
  | 'payment_without_invoice'
  | 'invoice_no_due_date'
  | 'stale_open_invoice'
  | 'balance_inconsistent'
  | 'payable_repeated';

export const RULE_IDS: readonly RuleId[] = [
  'consecutive_gap',
  'party_missing_tax_id',
  'tax_id_name_mismatch',
  'payment_without_invoice',
  'invoice_no_due_date',
  'stale_open_invoice',
  'balance_inconsistent',
  'payable_repeated',
];

export type Severity = 'alta' | 'media' | 'baja';

/** Orden para ordenar: 0 es lo más urgente. */
export const SEVERITY_RANK: Record<Severity, number> = { alta: 0, media: 1, baja: 2 };

export interface Finding {
  rule: RuleId;
  /**
   * Estable y determinista: la misma cosa produce la misma key en cada corrida,
   * para poder silenciarla («no es problema») y que no vuelva.
   */
  key: string;
  severity: Severity;
  title: string;
  detail: string;
  /** Plata en juego, completa (no abreviada), si aplica. */
  amount?: number;
  currency?: string;
  subject: {
    kind: 'invoice' | 'party' | 'movement' | 'series';
    id?: string;
    label: string;
  };
  suggestion: {
    text: string;
    /** Una frase lista para mandarle al chat de Cortex y que lo arregle. */
    prompt?: string;
  };
}

/** Keys que una persona marcó «no es problema». Permanente. */
export type Dismissals = ReadonlySet<string>;

export function applyDismissals(
  findings: readonly Finding[],
  dismissals: Dismissals | undefined,
): { kept: Finding[]; dismissed: number } {
  if (!dismissals || dismissals.size === 0) return { kept: [...findings], dismissed: 0 };
  const kept = findings.filter((f) => !dismissals.has(f.key));
  return { kept, dismissed: findings.length - kept.length };
}

// ---------------------------------------------------------------------------
// Las formas planas que leen las reglas (las llena read.ts)
// ---------------------------------------------------------------------------

/** Una fila de `accounting_invoices`, ya plana. Las anuladas vienen también. */
export interface ReviewInvoice {
  id: string;
  sourceSystem: string;
  docNumber: string | null;
  clientId: string | null;
  taxId: string | null;
  name: string | null;
  currency: string;
  total: number;
  balance: number;
  /** ISO YYYY-MM-DD. */
  issuedOn: string | null;
  dueOn: string | null;
  annulled: boolean;
}

/** Una fila de `ledger_movements`, ya plana. */
export interface ReviewMovement {
  id: string;
  kind: 'income' | 'expense' | 'receivable' | 'payable' | 'transfer';
  status: 'expected' | 'settled' | 'cancelled';
  amount: number;
  currency: string;
  /** ISO YYYY-MM-DD. */
  date: string;
  docNumber: string | null;
  counterpartyName: string | null;
  counterpartyTaxId: string | null;
  category: string | null;
  description: string;
  /** Si es copia de otra fila del libro, el id de la que manda. */
  duplicateOf: string | null;
  /** 'disputed' si está en disputa y no cuenta. */
  excludedReason: string | null;
}

/** Una fila de `payable_invoices` (factura de proveedor), ya plana. Sin las rechazadas. */
export interface ReviewPayable {
  id: string;
  /** correo, documento, contable, manual, chat. */
  source: string;
  docNumber: string | null;
  supplierTaxId: string | null;
  supplierName: string | null;
  currency: string;
  total: number;
  /** ISO YYYY-MM-DD. */
  issuedOn: string | null;
  status: string;
}
