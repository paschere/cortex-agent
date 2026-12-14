import type { HoyView } from '@/lib/hoy/view';
import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { ActivityTable } from './ActivityTable';
import { DianPanel } from './DianPanel';
import { HoyFlow } from './HoyFlow';
import { HoyHero } from './HoyHero';
import { HoyOperation } from './HoyOperation';
import { HoyReceivable } from './HoyReceivable';
import { HoyResult } from './HoyResult';
import { OpsRow } from './OpsRow';
import { SectionHead } from './SectionHead';
import { type DecideFn, type SnoozeFn, TodoList } from './TodoList';
import { WeekStrip } from './WeekStrip';

/**
 * «HOY»: FICHAS BLANCAS SOBRE EL SUELO GRIS, CON LOS NÚMEROS ADENTRO.
 *
 * Arriba, el saludo y una frase escrita con reglas (no un modelo): cómo está la
 * caja, qué te deben y cuántas cosas te necesitan. Luego, en este orden: lo que
 * espera tu decisión («Para ti, hoy»); «Esta semana» (vencido, lo que entra, lo
 * que se paga, la DIAN); la caja con su gráfico y la tira de indicadores; las
 * entradas y salidas semana a semana; cómo va el mes (sólo administradores);
 * quién te debe; la operación del día (vuelos y prealertas); lo que hace Cortex.
 * Sin la plata a la vista (módulo apagado) la página sigue siendo el saludo, los
 * pendientes y lo hecho. Se pinta igual en /piloto y en /v/hoy-showcase.
 *
 * Aquí no se pasa ninguna función a un componente de cliente: todo llega como
 * datos (ver `lib/hoy/insights.ts`) y cada gráfico escribe sus cifras.
 */
export function HoyDashboard({
  view,
  decide,
  snooze,
}: { view: HoyView; decide: DecideFn; snooze?: SnoozeFn }) {
  const ins = view.insights;
  return (
    <div className="stagger-rise mx-auto flex w-full max-w-[56rem] flex-col gap-6 pb-16 pt-2 sm:pt-6">
      <header className="flex flex-col gap-3">
        <p className="text-xs font-semibold text-ink-faint first-letter:uppercase">
          {view.dateLabel}
        </p>
        <h1 className="title-display text-[2.4rem] leading-[1.08] text-ink sm:text-[2.9rem]">
          {view.greeting}
          {view.firstName ? `, ${view.firstName}` : ''}.
        </h1>
        <p className="max-w-[46rem] text-balance text-lg leading-relaxed tracking-tight text-ink-muted sm:text-xl sm:leading-relaxed">
          {view.narrative.map((p, i) =>
            p.mark ? (
              <mark
                // biome-ignore lint/suspicious/noArrayIndexKey: frase fija, no se reordena.
                key={i}
                className="bg-transparent text-ink [background:linear-gradient(transparent_58%,rgb(var(--amber)/0.35)_58%)]"
              >
                {p.text}
              </mark>
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: frase fija, no se reordena.
              <span key={i}>{p.text}</span>
            ),
          )}
        </p>
      </header>

      <TodoList
        todos={view.todos}
        done={view.done}
        canDecide={view.canDecide}
        decide={decide}
        snooze={snooze}
        snoozed={view.snoozed ?? 0}
        more={view.todosMore}
        moreHref={view.todosMoreHref}
      />

      {ins && ins.week.length > 0 && <WeekStrip cards={ins.week} />}

      {view.money && view.money.metrics.length > 0 && (
        <div className="rounded-[28px] bg-surface p-5 shadow-card sm:p-6">
          <HoyHero metrics={view.money.metrics} kpis={view.money.kpis} today={view.today} />
        </div>
      )}

      {ins?.flow && (
        <div className="rounded-[28px] bg-surface p-5 shadow-card sm:p-6">
          <HoyFlow flow={ins.flow} />
        </div>
      )}

      {(ins?.result || ins?.receivable) && (
        <div className="grid items-start gap-6 lg:grid-cols-2">
          {ins.result && (
            <div className="rounded-[28px] bg-surface p-5 shadow-card sm:p-6">
              <HoyResult result={ins.result} />
            </div>
          )}
          {ins.receivable && (
            <div className="rounded-[28px] bg-surface p-5 shadow-card sm:p-6">
              <HoyReceivable data={ins.receivable} />
            </div>
          )}
        </div>
      )}

      {ins?.dian && (
        <div className="rounded-[28px] bg-surface p-5 shadow-card sm:p-6">
          <DianPanel dian={ins.dian} />
        </div>
      )}

      {ins?.operation && (
        <div className="rounded-[28px] bg-surface p-5 shadow-card sm:p-6">
          <HoyOperation op={ins.operation} />
        </div>
      )}

      {view.ops && view.ops.length > 0 && <OpsRow kpis={view.ops} />}

      {view.due && view.due.parties.length > 0 && !ins?.receivable && (
        <section
          aria-label="Quién te debe"
          className="flex flex-col gap-2 rounded-[28px] bg-surface p-5 shadow-card sm:p-6"
        >
          <SectionHead title="Quién te debe" href={view.due.href} hrefLabel="Abrir la cartera" />
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">
              Los clientes que más te deben: en total {view.due.total}, de lo cual{' '}
              {view.due.overdue} está vencido.
            </caption>
            <thead>
              <tr className="text-left text-xs text-ink-faint">
                <th scope="col" className="py-2 pr-3 font-semibold">
                  Cliente
                </th>
                <th scope="col" className="hidden py-2 pr-3 text-right font-semibold sm:table-cell">
                  Facturas
                </th>
                <th scope="col" className="py-2 pr-3 text-right font-semibold">
                  Debe
                </th>
                <th scope="col" className="py-2 text-right font-semibold">
                  Estado
                </th>
              </tr>
            </thead>
            <tbody>
              {view.due.parties.map((p) => (
                <tr key={p.name} className="border-t border-border">
                  <td className="max-w-0 truncate py-3 pr-3 font-semibold text-ink">{p.name}</td>
                  <td className="tabular hidden py-3 pr-3 text-right text-ink-muted sm:table-cell">
                    {p.count}
                  </td>
                  <td className="tabular whitespace-nowrap py-3 pr-3 text-right font-semibold tabular-nums text-ink">
                    {p.amount}
                  </td>
                  <td className="py-3 text-right">
                    <span
                      className={
                        p.late
                          ? 'whitespace-nowrap rounded-pill bg-rose-soft px-2.5 py-0.5 text-xs font-semibold text-rose'
                          : 'whitespace-nowrap text-xs text-ink-faint'
                      }
                    >
                      {p.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {view.activity && view.activity.length > 0 && (
        <div className="rounded-[28px] bg-surface p-5 shadow-card sm:p-6">
          <ActivityTable rows={view.activity} />
        </div>
      )}

      <p className="text-xs text-ink-faint">
        Lo que le pediste a Cortex en segundo plano está en{' '}
        <Link href="/tareas" className="font-semibold text-primary-ink hover:underline">
          Tareas
        </Link>
        .
      </p>

      {view.closing && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-5 text-sm text-ink-muted">
          <span className="text-base font-medium">{view.closing.text}</span>
          <Link
            href={view.closing.href}
            className="inline-flex items-center gap-1 font-semibold text-primary-ink hover:underline"
          >
            {view.closing.hrefLabel}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
          {view.panelHref && (
            <Link
              href={view.panelHref}
              className="ml-auto text-xs font-semibold text-ink-faint hover:text-ink"
            >
              Piloto automático
            </Link>
          )}
        </p>
      )}
    </div>
  );
}
