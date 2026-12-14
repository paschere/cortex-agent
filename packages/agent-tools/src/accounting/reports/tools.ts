import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { reportFilename } from '../../apps/automations/report-files';
import { bogotaToday } from '../../commitments/shape';
import { registerTool } from '../../index';
import { renderAccountingPdf } from './pdf';
import { readAccountingReport, reportSummary } from './read';
import { ACCOUNTING_REPORTS, ACCOUNTING_REPORT_INFO, longDay } from './types';

/** El nombre de la empresa, de «Datos de la empresa» (sección identidad). */
export async function reportCompanyName(db: SupabaseClient): Promise<string> {
  const { data, error } = await db
    .from('company_facts')
    .select('label, value')
    .eq('section', 'identidad')
    .limit(50);
  if (error) return 'la empresa';
  const facts = (data ?? []) as Array<{ label: string; value: string }>;
  const hit =
    facts.find((f) => /raz[oó]n social/i.test(f.label)) ??
    facts.find((f) => /\bnombre\b/i.test(f.label));
  return hit?.value?.trim().slice(0, 120) || 'la empresa';
}

/** Dónde se descarga un reporte contable (lo sirve la aplicación, con sesión). */
export function accountingReportPath(report: string, format: 'pdf' | 'xlsx'): string {
  return `/api/accounting/reports/${report}/${format}`;
}

/**
 * package.report — un reporte contable listo para descargar. Devuelve el
 * resumen (para decirlo en el chat) y los enlaces al PDF y al Excel.
 */
export const accountingReport = registerTool({
  id: 'package.report',
  description:
    'Get an ACCOUNTING REPORT as a downloadable PDF and Excel: "paquete" (everything: receivables, payables, income statement, contracted vs invoiced, what needs review), "cartera" (receivables with aging, balance per client and every open invoice), "por-pagar" (payables per supplier and every pending invoice), "resultados" (income statement of the year month by month from the accounting program), "por-facturar" (contracted/quoted vs invoiced per client) or "revision" (reviewer findings and unresolved duplicates). Use it for «descárgame la cartera en PDF», «pásame el estado de resultados», «necesito el reporte de cuentas por pagar en Excel», «dame el paquete contable». Returns a short summary plus pdfPath and xlsxPath: ALWAYS give the person both as markdown links exactly as returned (relative paths, they open with their session). If `missing` is not empty, say which sections could not be read. Read-only. To email it to someone use package.send.',
  inputSchema: z.object({
    report: z.enum(ACCOUNTING_REPORTS).describe('Which report.'),
  }),
  outputSchema: z.object({
    title: z.string(),
    summary: z.string(),
    pdfPath: z.string(),
    xlsxPath: z.string(),
    missing: z.array(z.string()),
  }),
  rateLimit: { perMinute: 6 },
  handler: async (input, ctx) => {
    const doc = await readAccountingReport(ctx.db, input.report, {
      company: await reportCompanyName(ctx.db),
      today: bogotaToday(),
      viewerId: ctx.userId,
    });
    return {
      title: `${doc.title} · ${doc.company} · ${doc.periodLabel}`,
      summary: reportSummary(doc),
      pdfPath: accountingReportPath(input.report, 'pdf'),
      xlsxPath: accountingReportPath(input.report, 'xlsx'),
      missing: doc.missing,
    };
  },
});

/**
 * package.send — manda un reporte contable por correo con el PDF adjunto. Es
 * un envío a un tercero: pide confirmación. Programado (schedule.create con
 * allowUnattendedWrites) llega solo cada mes.
 */
export const packageSend = registerTool({
  id: 'package.send',
  description:
    'EMAIL an accounting report as a PDF attachment to the accountant, the partners or a bank: by default the full accounting package ("paquete"); also "cartera", "por-pagar", "resultados", "por-facturar" or "revision". Use it for «mándale el paquete contable al contador», «envíale la cartera a gerencia@…». Needs at least one recipient email the person gave you — never guess an address. It reads the figures at send time, attaches the PDF and writes a short body with the key figures; if a section could not be read the email says so. To send it EVERY MONTH, create a schedule: schedule.create with kind "tool", toolId "package.send", toolInput {to, report}, a cron like "0 7 1 * *" in America/Bogota and allowUnattendedWrites true (ask the person first). Requires confirmation.',
  inputSchema: z.object({
    to: z.array(z.string().email()).min(1).max(5).describe('Recipient emails.'),
    report: z.enum(ACCOUNTING_REPORTS).optional().describe('Default "paquete".'),
    note: z
      .string()
      .max(600)
      .optional()
      .describe('A short message from the person, placed at the top of the email.'),
  }),
  outputSchema: z.object({
    sent: z.boolean(),
    to: z.array(z.string()),
    title: z.string(),
    missing: z.array(z.string()),
    reason: z.string().nullable(),
  }),
  requiresConfirmation: true,
  rateLimit: { perMinute: 3 },
  handler: async (input, ctx) => {
    const report = input.report ?? 'paquete';
    const today = bogotaToday();
    const doc = await readAccountingReport(ctx.db, report, {
      company: await reportCompanyName(ctx.db),
      today,
      viewerId: ctx.userId,
    });
    const title = `${doc.title} · ${doc.company} · ${doc.periodLabel}`;
    if (!ctx.sendDocumentEmail)
      return {
        sent: false,
        to: input.to,
        title,
        missing: doc.missing,
        reason: 'Desde aquí no se puede enviar correo. Descarga el PDF y envíalo tú.',
      };
    const pdf = renderAccountingPdf(doc, { name: doc.company });
    const text = [
      ...(input.note?.trim() ? [input.note.trim(), ''] : []),
      `Adjunto va ${ACCOUNTING_REPORT_INFO[report].title.toLowerCase()} de ${doc.company}, con corte al ${longDay(today)}.`,
      '',
      reportSummary(doc),
      ...(doc.missing.length
        ? [
            '',
            `Ojo: no se pudo leer ${doc.missing.map((m) => `«${m}»`).join(', ')}; el documento lo dice en su lugar.`,
          ]
        : []),
      '',
      'Las cifras van completas en pesos. Enviado con Cortex.',
    ].join('\n');
    const out = await ctx.sendDocumentEmail({
      to: input.to,
      subject: title.slice(0, 180),
      text,
      attachments: [
        {
          filename: reportFilename(`${doc.title} ${doc.company}`, today, 'pdf'),
          bytes: pdf,
          contentType: 'application/pdf',
        },
      ],
    });
    return {
      sent: out.sent,
      to: input.to,
      title,
      missing: doc.missing,
      reason: out.sent ? null : (out.reason ?? 'El correo no salió.'),
    };
  },
});
