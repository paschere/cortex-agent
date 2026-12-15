import { FinanceDashboard } from '@/components/finance/FinanceDashboard';
import { statusPill } from '@/components/finance/pieces';
import type { FinanceLinks } from '@/components/finance/types';
import { AreaKpiStrip } from '@/components/nav/AreaKpiStrip';
import { financeKpis } from '@/lib/area-kpis';
import { readFinanceDashboard } from '@/lib/finance/dashboard';
import { readDashboardParams } from '@/lib/finance/dashboard-shape';
import { readFinanceSources } from '@/lib/finance/sources';
import { requireSession } from '@/lib/session';
import { getOrgScopedClient } from '@/lib/supabase/service';
import { workspaceHref } from '@/lib/workspace-context';
import { bogotaToday, listTaxObligations, spanishDay } from '@cortex/agent-tools';
import {
  ArrowRight,
  ChevronDown,
  FileBarChart,
  FileSearch,
  FileText,
  Landmark,
  Target,
} from 'lucide-react';
import Link from 'next/link';
import { SourceClassification } from './SourceClassification';
import {
  decideRecurringAction,
  declareRecurringAction,
  deleteScenarioAction,
  saveFxRatesAction,
  saveMinimumCashAction,
  saveScenarioAction,
  updateBalance,
} from './actions';

export const dynamic = 'force-dynamic';

/**
 * FINANZAS: el panel de la plata de la empresa (components/finance), leído
 * en lib/finance/dashboard.ts con cada pieza aislada, y al final, plegados,
 * los documentos por clasificar de siempre.
 *
 * Parámetros: `?escenario=<id>` pinta un escenario guardado encima de la
 * proyección, `?estimadas=1` suma las ventas estimadas y `?minimo=<pesos>`
 * marca una caja mínima sólo para esta vista; sin él, manda la guardada de la
 * empresa (`ledger_settings`), que se fija con «Guardar como mínimo de la
 * empresa» o diciéndoselo a Cortex (`ledger.set_minimum_cash`).
 */
export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireSession();
  const db = getOrgScopedClient(user.organization.id);
  const params = readDashboardParams(await searchParams);
  // `org_admin` es el rol que la sesión le pone al dueño o admin de la empresa.
  const isAdmin = user.role === 'org_admin';
  const canClassify = user.organization.role === 'owner' || user.organization.role === 'admin';
  // La caja mínima de la empresa la guarda quien administra o es su dueño; la
  // acción lo vuelve a revisar en la base (ledger/plans.ts `saveLedgerSettings`).
  const canSaveMinimum =
    isAdmin || (user.organization.kind === 'company' && user.organization.role === 'owner');
  const href = (path: string) => workspaceHref(user.organization.id, path);

  const [dashboard, sourceRead] = await Promise.all([
    readFinanceDashboard(db, {
      userId: user.id,
      isAdmin,
      canSaveMinimum,
      today: bogotaToday(),
      ...params,
    }),
    readFinanceSources(db, { userId: user.id, canClassify })
      .then((result) => ({ result, error: undefined }))
      .catch(() => ({
        result: {
          sources: [],
          summary: {
            unclassified: 0,
            receivableConfirmed: 0,
            payableConfirmed: 0,
            payableByCurrency: [],
          },
          canClassify,
          truncated: false,
        },
        error:
          'El resto de Finanzas sigue disponible. Reintenta para cargar y clasificar los documentos de esta empresa.',
      })),
  ]);

  const sources = {
    ...sourceRead.result,
    sources: sourceRead.result.sources.map((source) => ({
      ...source,
      sourceHref: href(source.sourceHref),
    })),
  };
  const unclassified = sources.summary.unclassified;
  // El próximo impuesto (calendario tributario, 0180): una línea que lleva a
  // /impuestos. Si la lectura falla, la línea simplemente no sale.
  const nextTax = await listTaxObligations(db, {
    from: bogotaToday(),
    statuses: ['pendiente'],
    limit: 1,
  })
    .then((rows) => rows[0] ?? null)
    .catch(() => null);

  // La proyección se baja con lo mismo que se está viendo: escenario, ventas estimadas y mínimo.
  const exportParams = new URLSearchParams();
  if (params.scenarioId) exportParams.set('escenario', params.scenarioId);
  if (!params.includeEstimatedSales) exportParams.set('estimadas', '0');
  if (params.minimumCash) exportParams.set('minimo', String(params.minimumCash));
  const exportQuery = exportParams.size ? `?${exportParams.toString()}` : '';

  const links: FinanceLinks = {
    self: href('/finance'),
    chat: href('/chat'),
    payments: href('/payments'),
    bankImport: href('/payments#extractos'),
    accounting: href('/integrations#programas-contables'),
    classifyIncome: href(
      `/chat?prompt=${encodeURIComponent('Muéstrame los ingresos sin categoría de los últimos meses, propón la categoría de cada uno y, si estoy de acuerdo, clasifícalos.')}`,
    ),
    exports: {
      movementsXlsx: href('/api/finance/export/movimientos/xlsx'),
      movementsCsv: href('/api/finance/export/movimientos/csv'),
      forecastXlsx: href(`/api/finance/export/proyeccion/xlsx${exportQuery}`),
      forecastCsv: href(`/api/finance/export/proyeccion/csv${exportQuery}`),
    },
  };

  const kpis = financeKpis({
    cash: dashboard.cash.ok ? dashboard.cash.data : null,
    weeklyClosing: dashboard.forecast.ok
      ? dashboard.forecast.data.base.weeks.map((w) => ({ start: w.start, closing: w.closing }))
      : null,
    due: dashboard.due.ok ? dashboard.due.data : null,
    pnl: dashboard.pnl.ok ? dashboard.pnl.data : null,
    nextTax: nextTax ? { title: nextTax.title, dueLabel: spanishDay(nextTax.dueDate) } : null,
  });

  return (
    <FinanceDashboard
      kpis={<AreaKpiStrip kpis={kpis} hrefOf={href} label="Cifras de Plata" />}
      data={dashboard}
      links={links}
      actions={{
        updateBalance,
        saveScenario: saveScenarioAction,
        deleteScenario: deleteScenarioAction,
        declareRecurring: declareRecurringAction,
        decideRecurring: decideRecurringAction,
        saveMinimumCash: saveMinimumCashAction,
        saveFxRates: saveFxRatesAction,
      }}
      documents={
        <>
          <Link
            href={href('/impuestos')}
            className="flex items-center justify-between gap-3 rounded-card border border-border bg-surface px-5 py-4 shadow-card transition-colors hover:bg-surface-2 sm:px-6"
          >
            <span className="flex min-w-0 items-center gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-sm bg-primary-soft text-primary">
                <Landmark className="h-4 w-4" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-lg font-extrabold text-ink">Impuestos</span>
                <span className="block truncate text-xs text-ink-muted">
                  {nextTax
                    ? `Lo próximo: ${nextTax.title}, el ${spanishDay(nextTax.dueDate)}${nextTax.needsConfirmation ? ' (confirma con tu contador)' : ''}.`
                    : 'El calendario tributario de la empresa: renta, IVA, retención, ICA y PILA, con avisos.'}
                </span>
              </span>
            </span>
            <ArrowRight className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden />
          </Link>
          {/* Estados, presupuesto e informe para socios (0191). */}
          <nav aria-label="Estados y presupuesto" className="grid gap-3 sm:grid-cols-3">
            {[
              {
                path: '/estados',
                icon: FileBarChart,
                title: 'Estados financieros',
                body: 'Resultados contra el año anterior, balance e indicadores.',
              },
              {
                path: '/presupuesto',
                icon: Target,
                title: 'Presupuesto',
                body: 'Lo presupuestado contra lo real y el pronóstico a 12 meses.',
              },
              {
                path: '/informe-socios',
                icon: FileText,
                title: 'Informe para socios',
                body: 'El informe mensual de gerencia, con PDF y enlace.',
              },
            ].map((item) => (
              <Link
                key={item.path}
                href={href(item.path)}
                className="flex items-start gap-3 rounded-card border border-border bg-surface px-4 py-3 shadow-card transition-colors hover:bg-surface-2"
              >
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-sm bg-primary-soft text-primary">
                  <item.icon className="h-4 w-4" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-extrabold text-ink">{item.title}</span>
                  <span className="block text-xs text-ink-muted">{item.body}</span>
                </span>
              </Link>
            ))}
          </nav>
          <details
            id="documentos"
            className="group scroll-mt-6 rounded-card border border-border bg-surface shadow-card"
          >
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 sm:px-6 [&::-webkit-details-marker]:hidden">
              <span className="flex items-center gap-3">
                <span className="grid h-9 w-9 place-items-center rounded-sm bg-primary-soft text-primary">
                  <FileSearch className="h-4 w-4" aria-hidden />
                </span>
                <span>
                  <span className="block text-lg font-extrabold text-ink">
                    Documentos por clasificar
                  </span>
                  <span className="block text-xs text-ink-muted">
                    Facturas y documentos leídos: decide cuáles cuentan como por cobrar o por pagar.
                  </span>
                </span>
              </span>
              <span className="flex items-center gap-2">
                {unclassified > 0 && (
                  <span className={statusPill('amber')}>
                    {unclassified} {unclassified === 1 ? 'pendiente' : 'pendientes'}
                  </span>
                )}
                <ChevronDown
                  className="h-4 w-4 text-ink-faint transition-transform group-open:rotate-180"
                  aria-hidden
                />
              </span>
            </summary>
            <div className="border-t border-border px-5 py-5 sm:px-6">
              <SourceClassification
                key={user.organization.id}
                initial={sources}
                apiHref={href('/api/finance/sources')}
                extractionHref={href(
                  `/chat?prompt=${encodeURIComponent('Revisa los documentos de esta empresa que ya están en Conocimiento, extrae los datos de factura con su cita y muéstrame cuáles quedan listos para clasificar en Finanzas.')}`,
                )}
                error={sourceRead.error}
              />
            </div>
          </details>
        </>
      }
    />
  );
}
