import { ValidationError } from '@cortex/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadReviewInput } from './read';
import { type ReviewResult, runAccountingReview } from './run';
import type { Finding } from './types';

/**
 * EL REVISOR CONTABLE, CON LA BASE. Los hallazgos no se guardan: se calculan
 * cada vez sobre lo que hay. Lo único que vive en la base (0251) es lo que una
 * persona marcó «no es problema», para que no vuelva.
 */

const TABLE = 'accounting_review_dismissals';

export interface DismissalRow {
  id: string;
  findingKey: string;
  rule: string;
  title: string;
  note: string | null;
  dismissedBy: string | null;
  createdAt: string;
}

export async function listDismissals(db: SupabaseClient): Promise<DismissalRow[]> {
  const { data, error } = await db
    .from(TABLE)
    .select('id, finding_key, rule, title, note, dismissed_by, created_at')
    .order('created_at', { ascending: false })
    .limit(2000);
  if (error) throw error;
  return ((data ?? []) as Array<Record<string, string | null>>).map((r) => ({
    id: String(r.id),
    findingKey: String(r.finding_key),
    rule: String(r.rule),
    title: String(r.title),
    note: r.note ?? null,
    dismissedBy: r.dismissed_by ?? null,
    createdAt: String(r.created_at),
  }));
}

export interface AccountingReview extends ReviewResult {
  /** La revisión no alcanzó a leer todo (más de 20.000 filas): lo dice, no lo esconde. */
  partial: boolean;
  scanned: { invoices: number; movements: number };
}

/** Lee, corre las reglas y quita lo silenciado. Sólo lee. */
export async function reviewAccounting(
  db: SupabaseClient,
  opts: { today: string },
): Promise<AccountingReview> {
  const [input, dismissed] = await Promise.all([loadReviewInput(db, opts), listDismissals(db)]);
  const result = runAccountingReview({
    invoices: input.invoices,
    movements: input.movements,
    payables: input.payables,
    today: opts.today,
    dismissals: new Set(dismissed.map((d) => d.findingKey)),
  });
  return {
    ...result,
    partial: input.truncated.invoices || input.truncated.movements,
    scanned: { invoices: input.invoices.length, movements: input.movements.length },
  };
}

/**
 * «No es problema»: el hallazgo no vuelve a salir. Se exige que el hallazgo
 * exista HOY (se vuelve a calcular), para que nadie silencie una llave
 * inventada ni una que ya se arregló sola.
 */
export async function dismissFinding(
  db: SupabaseClient,
  input: { key: string; userId: string; note?: string | null; today: string },
): Promise<Finding> {
  const review = await reviewAccounting(db, { today: input.today });
  const finding = review.findings.find((f) => f.key === input.key);
  if (!finding)
    throw new ValidationError(
      'Ese hallazgo ya no aparece en la revisión (se arregló o ya estaba silenciado).',
    );
  const { error } = await db.from(TABLE).upsert(
    {
      finding_key: finding.key,
      rule: finding.rule,
      title: finding.title.slice(0, 300),
      note: input.note?.trim().slice(0, 500) || null,
      dismissed_by: input.userId,
    },
    { onConflict: 'organization_id,finding_key' },
  );
  if (error) throw error;
  return finding;
}

/** Deshacer: el hallazgo vuelve en la siguiente revisión si sigue siendo cierto. */
export async function restoreFinding(db: SupabaseClient, key: string): Promise<boolean> {
  const { data, error } = await db.from(TABLE).delete().eq('finding_key', key).select('id');
  if (error) throw error;
  return (data ?? []).length > 0;
}
