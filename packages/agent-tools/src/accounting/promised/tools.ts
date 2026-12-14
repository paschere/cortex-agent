import { z } from 'zod';
import { bogotaToday } from '../../commitments/shape';
import { registerTool } from '../../index';
import { moneyText } from '../../ledger/shape';
import { readPromisedVsInvoiced } from './read';

/**
 * promised.compare — lo contratado y cotizado contra lo facturado, por cliente.
 * Sólo lee.
 */
export const promisedCompare = registerTool({
  id: 'promised.compare',
  description:
    'Compare what was PROMISED to each client against what has been INVOICED: signed client contracts with a value (monthly fee × months elapsed, or total value pro-rated over its dates), quotes the client accepted and orders not yet invoiced, versus the invoices in the accounting program since those dates. Per client it says whether invoicing is up to date, how much is still to be invoiced («a Nexa ya tocaba facturarle $X y van $Y: faltan $Z»), or whether more was invoiced than agreed; and lists accepted quotes waiting for an invoice with how many days. Use it for «¿qué falta por facturar?», «¿estamos facturando lo que contratamos?», «cotizado vs facturado», «¿qué cotizaciones aceptadas no se han facturado?», «¿le estoy cobrando de más a alguien?». Invoices are matched to the CLIENT (by NIT), not to a specific contract: say so when a client has several. Read-only.',
  inputSchema: z.object({
    only: z
      .enum(['gaps', 'all'])
      .optional()
      .describe('gaps (default): only clients with something to look at. all: every client.'),
  }),
  outputSchema: z.object({
    markdown: z.string(),
    clients: z.number().int(),
    missing: z.number(),
  }),
  rateLimit: { perMinute: 10 },
  handler: async (input, ctx) => {
    const r = await readPromisedVsInvoiced(ctx.db, { today: bogotaToday() });
    if (!r.parties.length)
      return {
        clients: 0,
        missing: 0,
        markdown:
          'No hay con qué comparar: no hay contratos de clientes firmados con valor, ni cotizaciones aceptadas o pedidos sin facturar. Los contratos se registran en Contratos y las cotizaciones en Ventas.',
      };
    const shown = (
      input.only === 'all' ? r.parties : r.parties.filter((p) => p.state !== 'al_dia')
    ).slice(0, 30);
    const out: string[] = [
      `Comparé ${r.counted.contracts} contrato(s) y ${r.counted.quotes} cotización(es) o pedido(s) contra ${r.counted.invoices} factura(s). Falta por facturar: **${moneyText(r.totals.missing, 'COP')}**${r.totals.over > 0 ? `; facturado por encima de lo pactado: ${moneyText(r.totals.over, 'COP')}` : ''}.`,
    ];
    if (!shown.length) out.push('Todos los clientes con contrato o cotización van al día.');
    for (const p of shown) {
      out.push(`- ${p.sentence}`);
      for (const l of p.lines)
        out.push(
          `  - ${l.kind === 'contrato' ? 'Contrato' : 'Cotización'} «${l.label}»: ${moneyText(l.promised, p.currency)}${l.monthly ? ' (mensual, meses corridos)' : ''}${l.expected === null ? ' — sin fechas' : ''}`,
        );
    }
    if (r.quotesWaiting.length) {
      out.push('', 'Cotizaciones aceptadas y pedidos sin factura:');
      for (const q of r.quotesWaiting.slice(0, 15))
        out.push(
          `- ${q.label} · ${q.party} · ${moneyText(q.total, q.currency)} · hace ${q.days} día(s)`,
        );
    }
    out.push('', 'Las facturas se atribuyen al cliente (por NIT), no a un contrato en particular.');
    if (r.partial)
      out.push('Ojo: hay más facturas de las que alcancé a leer; lo facturado puede estar corto.');
    return { clients: r.parties.length, missing: r.totals.missing, markdown: out.join('\n') };
  },
});
