import { ValidationError } from '@cortex/core';
import { z } from 'zod';
import { isCompanyManager } from '../directory/store';
import { registerTool } from '../index';
import { moneyText } from '../ledger/shape';
import type { ReviewSide } from './candidates';
import { listReviews, resolveReview, scanInvoiceDuplicates } from './reviews';

/**
 * LA COLA DE POSIBLES DUPLICADOS, POR TEXTO (0249).
 *
 *   duplicates.list     qué pares de fuentes distintas pueden ser el
 *                                  mismo hecho, por qué, y si hoy cuentan una
 *                                  vez o las dos. Vuelve a buscar antes de
 *                                  contestar. Sólo lee.
 *   duplicates.resolve  lo que la persona decide sobre un par:
 *                                  es la misma, o son dos. Pide confirmación,
 *                                  porque cambia cifras.
 */

function sideText(s: ReviewSide): string {
  const bits = [
    s.origin,
    s.number ?? 'sin número',
    s.party ?? 'sin tercero',
    s.taxId ? `NIT ${s.taxId}` : 'sin NIT',
    s.total == null ? null : moneyText(s.total, s.currency ?? 'COP'),
    s.date,
  ].filter(Boolean);
  return bits.join(' · ');
}

export const accountingDuplicatesList = registerTool({
  id: 'duplicates.list',
  description:
    'List the POSSIBLE DUPLICATES between sources: pairs of invoices or cash movements that arrived through two different sources (accounting program, a read document, a bank statement, a sheet) and that Cortex could not confirm on its own to be the same fact. Each pair says where each side comes from, number, party, NIT, amount and date, why they look alike, and what happens TODAY («cuentan una sola vez» = merged on weak evidence, «cuentan las dos» = both in the figures until someone decides). It re-scans the invoices before answering. Use it for «¿hay algo duplicado?», «¿por qué no me cuadra la cartera?», «¿esta factura está dos veces?», or when Hoy says there are pairs to review. Read-only; to decide a pair use duplicates.resolve with its id.',
  inputSchema: z.object({
    status: z
      .enum(['open', 'same', 'different'])
      .optional()
      .describe('open (default): waiting for a decision. same / different: already decided.'),
  }),
  outputSchema: z.object({
    markdown: z.string(),
    pairs: z.number().int(),
    countingTwice: z.number().int(),
  }),
  rateLimit: { perMinute: 20 },
  handler: async (input, ctx) => {
    const status = input.status ?? 'open';
    if (status === 'open') {
      try {
        await scanInvoiceDuplicates(ctx.db);
      } catch {
        // Si no se puede volver a buscar, se contesta con lo que ya había en la cola.
      }
    }
    const reviews = await listReviews(ctx.db, { status, limit: 50 });
    if (!reviews.length)
      return {
        pairs: 0,
        countingTwice: 0,
        markdown:
          status === 'open'
            ? 'No hay posibles duplicados por revisar: nada que haya llegado por dos fuentes se quedó en duda.'
            : 'Todavía no hay pares decididos.',
      };
    const twice = reviews.filter((r) => !r.autoMerged).length;
    const lines = reviews.map((r, i) =>
      [
        `${i + 1}. **${r.domain === 'invoice' ? 'Factura' : 'Movimiento'}** — ${r.reasonText}`,
        `   - ${sideText(r.left)}`,
        `   - ${sideText(r.right)}`,
        status === 'open'
          ? `   - Hoy: ${r.autoMerged ? 'cuentan una sola vez' : 'cuentan las dos'} · id \`${r.id}\``
          : `   - Decidido: ${r.status === 'same' ? 'es la misma (cuenta una vez)' : 'son dos (cuentan las dos)'} · id \`${r.id}\``,
      ].join('\n'),
    );
    const head =
      status === 'open'
        ? `${reviews.length} ${reviews.length === 1 ? 'par por revisar' : 'pares por revisar'}${twice ? `; ${twice} ${twice === 1 ? 'está contando' : 'están contando'} dos veces en las cifras` : ''}.`
        : `${reviews.length} ${reviews.length === 1 ? 'par decidido' : 'pares decididos'}.`;
    return {
      pairs: reviews.length,
      countingTwice: twice,
      markdown: `${head}\n\n${lines.join('\n')}\n\nSe resuelven aquí (dime «la 1 es la misma», «la 2 son dos») o en Cartera y pagos → Posibles duplicados entre fuentes.`,
    };
  },
});

export const accountingDuplicatesResolve = registerTool({
  id: 'duplicates.resolve',
  description:
    'Record what the person decided about ONE pair from duplicates.list: «same» (it is the same invoice or movement: count it once) or «different» (they are two: count both, and never merge them again). «reopen» undoes a decision. It changes figures (cartera, cash ledger) but deletes nothing: both records stay. Only people who manage the company can decide. Pass the pair id exactly as listed; never guess a decision the person did not state. Requires confirmation.',
  inputSchema: z.object({
    id: z.string().uuid().describe('The pair id from duplicates.list.'),
    decision: z.enum(['same', 'different', 'reopen']),
    note: z.string().trim().max(300).optional().describe('Why, in the person’s words.'),
  }),
  outputSchema: z.object({ markdown: z.string(), status: z.string() }),
  requiresConfirmation: true,
  rateLimit: { perMinute: 20 },
  handler: async (input, ctx) => {
    if (!(await isCompanyManager(ctx.db, ctx.userId)))
      throw new ValidationError('Sólo quien administra la empresa decide sobre duplicados.');
    const review = await resolveReview(ctx.db, {
      id: input.id,
      decision: input.decision === 'reopen' ? 'open' : input.decision,
      userId: ctx.userId,
      note: input.note ?? null,
    });
    const what = `${review.left.origin} ${review.left.number ?? ''}`.trim();
    const other = `${review.right.origin} ${review.right.number ?? ''}`.trim();
    return {
      status: review.status,
      markdown:
        review.status === 'same'
          ? `Listo: «${what}» y «${other}» cuentan una sola vez. Los dos registros siguen guardados.`
          : review.status === 'different'
            ? `Listo: «${what}» y «${other}» son dos y cuentan las dos. No las vuelvo a unir.`
            : `Reabrí el par «${what}» / «${other}»: vuelve a decidir la regla hasta que alguien lo resuelva.`,
    };
  },
});
