import { z } from 'zod';
import { bogotaToday } from '../../commitments/shape';
import { registerTool } from '../../index';
import { dayWord, cop } from './dates';
import { readCatchup } from './read';

/**
 * «PONER LA CONTABILIDAD AL DÍA», POR TEXTO.
 *
 *   accounting.catchup   la lista ordenada de pasos para dejar la contabilidad
 *                        al día, con cuántos casos, cuánta plata y qué hacer en
 *                        cada uno, más las recomendaciones. Sólo lee.
 */

const SEVERITY_LABEL = { alta: 'Urgente', media: 'Importante', baja: 'Menor' } as const;

export const accountingCatchup = registerTool({
  id: 'accounting.catchup',
  description:
    'Build the «poner la contabilidad al día» plan: an ORDERED list of steps to bring the books up to date (sync the accounting program, import bank statements and reconcile bank credits, categorize ledger movements, resolve possible duplicates, work through the accounting reviewer findings, attach support to supplier invoices, reconcile Cortex totals with the accounting program, close each month), each with how many cases, the money involved, a concrete recommendation, the screen where it is solved and — when a tool does it — the direct action; plus a «% al día», the date up to which the books are closed and the bank statements reach, and data-driven recommendations (overdue receivables concentrated in a few clients, expenses without support, taxes due soon, supplier invoices due this week). Use it for «¿qué me falta para tener la contabilidad al día?», «¿en qué voy atrasado?», «¿qué hago primero?», «prepárame el cierre» or when Hoy mentions it. Read-only: it changes nothing; do the steps with the tool each one names, asking the person where the tool needs confirmation.',
  inputSchema: z.object({}),
  outputSchema: z.object({
    markdown: z.string(),
    percent: z.number().int(),
    steps: z.number().int(),
  }),
  rateLimit: { perMinute: 6 },
  handler: async (_input, ctx) => {
    const today = bogotaToday();
    const { plan, recommendations } = await readCatchup(ctx.db, { today });
    const head = [
      `**Contabilidad al día: ${plan.percent} %**`,
      plan.closedThrough ? `Cerrada hasta el ${dayWord(plan.closedThrough, today)}.` : 'Ningún mes cerrado todavía.',
      plan.reconciledThrough
        ? `Extractos del banco hasta el ${dayWord(plan.reconciledThrough, today)}.`
        : null,
      plan.moneyAtStake > 0 ? `En juego: ${cop(plan.moneyAtStake)}.` : null,
    ]
      .filter(Boolean)
      .join(' ');
    const steps = plan.steps.length
      ? plan.steps
          .map((s) =>
            [
              `${s.order}. **${s.title}** — ${SEVERITY_LABEL[s.severity]}${s.amount ? ` · ${cop(s.amount)}` : ''}`,
              `   ${s.why}`,
              `   Qué hacer: ${s.recommendation} (${s.href})${s.action ? ` · herramienta: \`${s.action.toolId}\`` : ''}`,
            ].join('\n'),
          )
          .join('\n\n')
      : 'No hay nada pendiente de lo que Cortex puede revisar.';
    const unread = plan.unreadable.length
      ? `\n\nNo pude leer: ${plan.unreadable.map((u) => u.label.toLowerCase()).join('; ')}. No lo conté como resuelto.`
      : '';
    const recs = recommendations.length
      ? `\n\n**Recomendaciones**\n${recommendations
          .map((r) => `- **${r.title}.** ${r.detail} (de: ${r.source})`)
          .join('\n')}`
      : '';
    return {
      percent: plan.percent,
      steps: plan.steps.length,
      markdown: `${head}\n\n${steps}${unread}${recs}`,
    };
  },
});
