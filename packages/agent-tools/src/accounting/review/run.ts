import {
  consecutiveGaps,
  invoicesWithoutDueDate,
  negativeOrOverBalance,
  partiesMissingTaxId,
  paymentsWithoutInvoice,
  repeatedPayables,
  sameTaxIdDifferentNames,
  staleOpenInvoices,
} from './rules';
import {
  type Dismissals,
  type Finding,
  RULE_IDS,
  type ReviewInvoice,
  type ReviewMovement,
  type ReviewPayable,
  type RuleId,
  SEVERITY_RANK,
  applyDismissals,
} from './types';

export interface ReviewInput {
  invoices: readonly ReviewInvoice[];
  movements: readonly ReviewMovement[];
  /** Facturas de proveedor (Por pagar). Opcional: sin ellas esa regla no corre. */
  payables?: readonly ReviewPayable[];
  /** ISO YYYY-MM-DD: «hoy» en Bogotá. Se recibe para que la corrida sea reproducible. */
  today: string;
  dismissals?: Dismissals;
}

export interface ReviewResult {
  findings: Finding[];
  /** Cuántos hallazgos quedan por regla (ya sin los silenciados). */
  byRule: Record<RuleId, number>;
  /** Cuántos se quitaron por estar silenciados. */
  dismissed: number;
}

/**
 * Corre todas las reglas, quita lo que una persona silenció y ordena: primero
 * lo más grave y, a igual gravedad, lo que más plata mueve. El desempate por
 * key hace el orden idéntico entre corridas.
 */
export function runAccountingReview(input: ReviewInput): ReviewResult {
  const all: Finding[] = [
    ...consecutiveGaps(input.invoices),
    ...partiesMissingTaxId(input.invoices),
    ...sameTaxIdDifferentNames(input.invoices),
    ...paymentsWithoutInvoice(input.movements, input.today),
    ...invoicesWithoutDueDate(input.invoices),
    ...staleOpenInvoices(input.invoices, input.today),
    ...negativeOrOverBalance(input.invoices),
    ...repeatedPayables(input.payables ?? []),
  ];
  const { kept, dismissed } = applyDismissals(all, input.dismissals);
  kept.sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      (b.amount ?? 0) - (a.amount ?? 0) ||
      (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
  );
  const byRule = Object.fromEntries(RULE_IDS.map((r) => [r, 0])) as Record<RuleId, number>;
  for (const f of kept) byRule[f.rule] += 1;
  return { findings: kept, byRule, dismissed };
}
