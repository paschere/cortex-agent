import { ValidationError } from '@cortex/core';
import { z } from 'zod';
import { bogotaToday } from '../../commitments/shape';
import { isCompanyManager } from '../../directory/store';
import { registerTool } from '../../index';
import { moneyText } from '../../ledger/shape';
import { dismissFinding, listDismissals, restoreFinding, reviewAccounting } from './store';
import type { Finding } from './types';

/**
 * EL REVISOR CONTABLE, POR TEXTO.
 *
 *   reviewer.run      corre las reglas ahora y cuenta lo que encontró, de lo
 *                     más grave a lo menos, con qué hacer. Sólo lee.
 *   reviewer.dismiss  «eso no es problema» (o deshacerlo). Pide confirmación:
 *                     lo silenciado no vuelve a salir.
 */

const SEVERITY_LABEL: Record<Finding['severity'], string> = {
  alta: 'Grave',
  media: 'Revisar',
  baja: 'Menor',
};

function line(f: Finding, i: number): string {
  const amount = f.amount ? ` · ${moneyText(f.amount, f.currency ?? 'COP')}` : '';
  return [
    `${i + 1}. **${f.title}**${amount} — ${SEVERITY_LABEL[f.severity]}`,
    `   ${f.detail}`,
    `   Qué hacer: ${f.suggestion.text}`,
    `   llave \`${f.key}\``,
  ].join('\n');
}

export const reviewerRun = registerTool({
  id: 'reviewer.run',
  description:
    'Run the ACCOUNTING REVIEWER now: deterministic checks over what is already synced that find things a person should look at — gaps in the invoice numbering of a series («faltan FV-2-104 a FV-2-106»), clients invoiced without NIT, the same NIT written with different names, money that came in and names no invoice, open invoices without a due date, receivables older than a year, balances that cannot be (negative or bigger than the total). Each finding has severity, the money involved, what to do, and a stable key. Use it for «¿qué está mal en la contabilidad?», «revisa la contabilidad», «¿hay algo raro?», «¿falta alguna factura?», before closing a month, or before sending reports to the accountant. Read-only: it fixes nothing. Findings a person marked «no es problema» do not come back (see reviewer.dismiss).',
  inputSchema: z.object({
    show: z
      .enum(['findings', 'dismissed'])
      .optional()
      .describe('findings (default): what is wrong now. dismissed: what was silenced, to undo it.'),
  }),
  outputSchema: z.object({
    markdown: z.string(),
    findings: z.number().int(),
    serious: z.number().int(),
  }),
  rateLimit: { perMinute: 10 },
  handler: async (input, ctx) => {
    if (input.show === 'dismissed') {
      const rows = await listDismissals(ctx.db);
      return {
        findings: 0,
        serious: 0,
        markdown: rows.length
          ? `Marcado «no es problema» (${rows.length}):\n\n${rows
              .slice(0, 40)
              .map(
                (r, i) =>
                  `${i + 1}. ${r.title}${r.note ? ` — «${r.note}»` : ''} · llave \`${r.findingKey}\``,
              )
              .join('\n')}\n\nPara que uno vuelva a salir, dime cuál.`
          : 'Nada está marcado como «no es problema».',
      };
    }
    const review = await reviewAccounting(ctx.db, { today: bogotaToday() });
    const serious = review.findings.filter((f) => f.severity === 'alta').length;
    if (!review.findings.length)
      return {
        findings: 0,
        serious: 0,
        markdown: `Revisé ${review.scanned.invoices} facturas y ${review.scanned.movements} movimientos: no encontré nada que revisar.${review.dismissed ? ` (${review.dismissed} hallazgo(s) están marcados «no es problema».)` : ''}${review.partial ? ' Ojo: hay más datos de los que alcancé a leer; la revisión es parcial.' : ''}`,
      };
    const shown = review.findings.slice(0, 25);
    const head = `Revisé ${review.scanned.invoices} facturas y ${review.scanned.movements} movimientos: ${review.findings.length} ${review.findings.length === 1 ? 'cosa por revisar' : 'cosas por revisar'}${serious ? `, ${serious} ${serious === 1 ? 'grave' : 'graves'}` : ''}.`;
    const tail = [
      review.findings.length > shown.length
        ? `Muestro las ${shown.length} más importantes de ${review.findings.length}.`
        : null,
      review.dismissed
        ? `${review.dismissed} hallazgo(s) marcados «no es problema» no se muestran.`
        : null,
      review.partial
        ? 'Ojo: hay más datos de los que alcancé a leer; la revisión es parcial.'
        : null,
      'Si alguno no es un problema, dímelo y no vuelve a salir.',
    ].filter(Boolean);
    return {
      findings: review.findings.length,
      serious,
      markdown: `${head}\n\n${shown.map(line).join('\n')}\n\n${tail.join(' ')}`,
    };
  },
});

export const reviewerDismiss = registerTool({
  id: 'reviewer.dismiss',
  description:
    'Mark ONE finding of reviewer.run as «no es problema» so it never comes back (dismiss), or bring a silenced one back (restore). Use only when the person says so about a specific finding («ese salto es porque cambiamos de resolución», «ese cliente es del exterior y no tiene NIT»); pass the finding key exactly as listed and their reason as note. Never dismiss on your own, and never dismiss to make a review look clean. Only company managers. Requires confirmation.',
  inputSchema: z.object({
    key: z.string().trim().min(3).max(400).describe('The finding key from reviewer.run.'),
    action: z.enum(['dismiss', 'restore']).optional().describe('dismiss (default) or restore.'),
    note: z.string().trim().max(500).optional().describe('Why, in the person’s words.'),
  }),
  outputSchema: z.object({ markdown: z.string() }),
  requiresConfirmation: true,
  rateLimit: { perMinute: 20 },
  handler: async (input, ctx) => {
    if (!(await isCompanyManager(ctx.db, ctx.userId)))
      throw new ValidationError('Sólo quien administra la empresa silencia hallazgos.');
    if (input.action === 'restore') {
      const done = await restoreFinding(ctx.db, input.key);
      return {
        markdown: done
          ? 'Listo: ese hallazgo vuelve a salir en la revisión si sigue siendo cierto.'
          : 'Ese hallazgo no estaba silenciado.',
      };
    }
    const finding = await dismissFinding(ctx.db, {
      key: input.key,
      userId: ctx.userId,
      note: input.note ?? null,
      today: bogotaToday(),
    });
    return {
      markdown: `Listo: «${finding.title}» queda como «no es problema» y no vuelve a salir.`,
    };
  },
});
