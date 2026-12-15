import { readBranding } from '@/lib/branding/store';
import { maskPayroll, readDashboardParams } from '@/lib/finance/dashboard-shape';
import { forecastTables, movementsTable, tableCsv } from '@/lib/finance/export';
import { requireSession } from '@/lib/session';
import { getOrgScopedClient } from '@/lib/supabase/service';
import { buildReportXlsx, isModuleEnabled, reportFilename } from '@cortex/agent-tools';
import { runForecast } from '@cortex/agent-tools/src/ledger/plans';
import { maskPayrollForecast } from '@cortex/agent-tools/src/ledger/privacy';
import { listMovements } from '@cortex/agent-tools/src/ledger/store';
import type { NextRequest } from 'next/server';

/**
 * Lo de Finanzas en Excel o CSV, con sesión:
 *   /api/finance/export/movimientos/<xlsx|csv>   el libro (último año, o ?desde=&hasta=)
 *   /api/finance/export/proyeccion/<xlsx|csv>    la caja de 13 semanas (mismos
 *                                                 parámetros que /finance: ?escenario, ?estimadas, ?minimo)
 * La nómina sale como total confidencial para quien no administra. El CSV de
 * la proyección trae la tabla por semana; el Excel, todas las hojas.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function bogotaToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
}

function yearAgo(today: string): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  return d.toISOString().slice(0, 10);
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ kind: string; format: string }> },
) {
  const { kind, format } = await params;
  const user = await requireSession().catch(() => null);
  if (!user) return new Response('Unauthorized', { status: 401 });
  if ((kind !== 'movimientos' && kind !== 'proyeccion') || (format !== 'xlsx' && format !== 'csv'))
    return new Response('Not found', { status: 404 });
  const db = getOrgScopedClient(user.organization.id);
  if (!(await isModuleEnabled(db, 'finance'))) return new Response('Not found', { status: 404 });

  const isAdmin = user.role === 'org_admin';
  const today = bogotaToday();
  const branding = await readBranding(db).catch(() => null);
  const company = branding?.display_name?.trim() || user.organization.name || 'la empresa';
  const q = req.nextUrl.searchParams;

  let tables: ReturnType<typeof forecastTables>;
  let title: string;
  try {
    if (kind === 'movimientos') {
      const from = DAY.test(q.get('desde') ?? '') ? (q.get('desde') as string) : yearAgo(today);
      const to = DAY.test(q.get('hasta') ?? '') ? (q.get('hasta') as string) : undefined;
      const { rows } = await listMovements(db, { from, to });
      tables = [movementsTable(rows, { isAdmin })];
      title = 'Movimientos';
    } else {
      const p = readDashboardParams(Object.fromEntries(q.entries()));
      const run = await runForecast(db, {
        today,
        scenarioId: p.scenarioId ?? undefined,
        includeEstimatedSales: p.includeEstimatedSales,
        minimumCash: p.minimumCash ?? undefined,
      });
      const result = run.scenario ?? run.base;
      tables = forecastTables(isAdmin ? result : maskPayroll(maskPayrollForecast(result)));
      title = 'Proyección de caja';
    }
  } catch {
    return new Response('No se pudo leer Finanzas. Intenta de nuevo.', { status: 500 });
  }

  const headers = {
    'Cache-Control': 'private, no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    'X-Content-Type-Options': 'nosniff',
  };
  if (format === 'csv') {
    const body = tableCsv(tables[0] as (typeof tables)[number]);
    const name = reportFilename(`${title} ${company}`, today, 'xlsx').replace(/\.xlsx$/, '.csv');
    return new Response(body, {
      status: 200,
      headers: {
        ...headers,
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${name}"`,
      },
    });
  }
  const bytes = await buildReportXlsx(`${title} · ${company}`, tables, new Date());
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      ...headers,
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Length': String(bytes.byteLength),
      'Content-Disposition': `attachment; filename="${reportFilename(`${title} ${company}`, today, 'xlsx')}"`,
    },
  });
}
