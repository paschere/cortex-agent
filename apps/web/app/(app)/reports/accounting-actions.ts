'use server';

import { REPORT_INFO, type ReportId, parseRecipients } from '@/components/accounting/report-links';
import { canManageAccounting } from '@/lib/accounting/card';
import { readBranding } from '@/lib/branding/store';
import { sendEmail } from '@/lib/email';
import { requireSession } from '@/lib/session';
import { getOrgScopedClient } from '@/lib/supabase/service';
import {
  accountingLongDay,
  bogotaToday,
  isAccountingReportId,
  isModuleEnabled,
  readAccountingReport,
  renderAccountingPdf,
  reportFilename,
  reportSummary,
} from '@cortex/agent-tools';

export interface SendReportResult {
  ok: boolean;
  message: string;
}

/**
 * Enviar un reporte contable por correo con el PDF adjunto, desde la pantalla.
 * Lo hace una persona con su clic (no Cortex por su cuenta) y sólo quien
 * administra la empresa: es información financiera saliendo a un tercero.
 */
export async function sendAccountingReport(input: {
  report: string;
  to: string;
  note?: string;
}): Promise<SendReportResult> {
  const user = await requireSession();
  if (!canManageAccounting(user.role))
    return { ok: false, message: 'Sólo quien administra la empresa puede enviar estos reportes.' };
  if (!isAccountingReportId(input.report)) return { ok: false, message: 'Ese reporte no existe.' };
  const { emails, bad } = parseRecipients(input.to ?? '');
  if (bad.length) return { ok: false, message: `Revisa este correo: ${bad.join(', ')}.` };
  if (!emails.length) return { ok: false, message: 'Escribe al menos un correo.' };

  const db = getOrgScopedClient(user.organization.id);
  if (!(await isModuleEnabled(db, 'finance')))
    return { ok: false, message: 'El módulo de finanzas está apagado en esta empresa.' };
  const today = bogotaToday();
  const branding = await readBranding(db).catch(() => null);
  const company = branding?.display_name?.trim() || user.organization.name || 'la empresa';
  const report = input.report as ReportId;
  const doc = await readAccountingReport(db, report, { company, today, viewerId: user.id });
  const pdf = renderAccountingPdf(doc, { name: company });
  const note = input.note?.trim().slice(0, 600);
  const text = [
    ...(note ? [note, ''] : []),
    `Adjunto va ${REPORT_INFO[report].title.toLowerCase()} de ${company}, con corte al ${accountingLongDay(today)}.`,
    '',
    reportSummary(doc),
    ...(doc.missing.length
      ? [
          '',
          `Ojo: no se pudo leer ${doc.missing.map((m) => `«${m}»`).join(', ')}; el documento lo dice en su lugar.`,
        ]
      : []),
    '',
    `Enviado por ${user.name || user.email} con Cortex. Las cifras van completas en pesos.`,
  ].join('\n');
  const out = await sendEmail({
    to: emails,
    subject: `${doc.title} · ${company} · ${doc.periodLabel}`.slice(0, 180),
    text,
    attachments: [
      {
        filename: reportFilename(`${doc.title} ${company}`, today, 'pdf'),
        contentBase64: Buffer.from(pdf).toString('base64'),
        contentType: 'application/pdf',
      },
    ],
  });
  if (!out.sent)
    return {
      ok: false,
      message:
        out.reason === 'RESEND_API_KEY not configured'
          ? 'El envío de correo no está configurado en esta instalación. Descarga el PDF y envíalo tú.'
          : 'El correo no salió. Inténtalo de nuevo o descarga el PDF.',
    };
  return {
    ok: true,
    message: `Enviado a ${emails.join(', ')}${doc.missing.length ? `. Ojo: faltó ${doc.missing.join(', ')}.` : '.'}`,
  };
}
