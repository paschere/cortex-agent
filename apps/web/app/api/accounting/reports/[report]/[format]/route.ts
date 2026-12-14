import { readBranding } from '@/lib/branding/store';
import { requireSession } from '@/lib/session';
import { getOrgScopedClient } from '@/lib/supabase/service';
import {
  buildReportXlsx,
  isAccountingReportId,
  isModuleEnabled,
  readAccountingReport,
  renderAccountingPdf,
  reportFilename,
  reportTables,
} from '@cortex/agent-tools';
import type { NextRequest } from 'next/server';

/**
 * Un reporte contable en PDF o en Excel, con sesión: /api/accounting/reports/
 * <paquete|cartera|por-pagar|resultados|por-facturar|revision>/<pdf|xlsx>.
 * Las cifras se leen en el momento, con las mismas lecturas de las pantallas.
 * `?descargar=1` lo baja como archivo; sin él el PDF abre en el navegador.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

function bogotaToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ report: string; format: string }> },
) {
  const { report, format } = await params;
  const user = await requireSession().catch(() => null);
  if (!user) return new Response('Unauthorized', { status: 401 });
  if (!isAccountingReportId(report) || (format !== 'pdf' && format !== 'xlsx'))
    return new Response('Not found', { status: 404 });
  const db = getOrgScopedClient(user.organization.id);
  if (!(await isModuleEnabled(db, 'finance'))) return new Response('Not found', { status: 404 });

  const today = bogotaToday();
  const branding = await readBranding(db).catch(() => null);
  const company = branding?.display_name?.trim() || user.organization.name || 'la empresa';
  const doc = await readAccountingReport(db, report, { company, today, viewerId: user.id });
  const download = req.nextUrl.searchParams.get('descargar') === '1' || format === 'xlsx';
  const filename = reportFilename(`${doc.title} ${company}`, today, format);
  const bytes =
    format === 'pdf'
      ? renderAccountingPdf(doc, { name: company })
      : await buildReportXlsx(`${doc.title} · ${company}`, reportTables(doc), new Date());
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'Content-Type':
        format === 'pdf'
          ? 'application/pdf'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Length': String(bytes.byteLength),
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
