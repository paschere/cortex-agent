import { pillLink, pillPrimary, statusPill } from '@/components/finance/pieces';
import { PageHeader } from '@/components/ui/page-header';
import { Panel } from '@/components/ui/panel';
import type { CatchupPlan, Recommendation, StoredCrosscheck } from '@cortex/agent-tools';
import { AlertTriangle, CheckCircle2, ListChecks, Lock, MessageSquare, Scale } from 'lucide-react';
import Link from 'next/link';

/**
 * «PONER LA CONTABILIDAD AL DÍA»: el avance, los pasos en orden, el cuadre
 * contra el programa y las recomendaciones. Sin estado de cliente: cada paso es
 * un enlace a donde se resuelve, y «Hacerlo con Cortex» abre el chat con la
 * frase lista.
 */

const SEVERITY = {
  alta: { label: 'Urgente', tone: 'rose' },
  media: { label: 'Importante', tone: 'amber' },
  baja: { label: 'Menor', tone: 'neutral' },
} as const;

const REC_TONE = { bad: 'rose', warn: 'amber', info: 'neutral' } as const;

const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

function dayText(day: string): string {
  return `${Number(day.slice(8, 10))} de ${MONTHS[Number(day.slice(5, 7)) - 1] ?? ''} de ${day.slice(0, 4)}`;
}

function periodText(period: string): string {
  return `${MONTHS[Number(period.slice(5, 7)) - 1] ?? period} ${period.slice(0, 4)}`;
}

const pesos = (n: number) => `$ ${Math.round(n).toLocaleString('es-CO')}`;

const KIND_LABEL: Record<string, string> = {
  ventas: 'Ventas facturadas',
  compras: 'Compras',
  cartera: 'Cartera',
  por_pagar: 'Por pagar',
};

export function CatchupScreen({
  plan,
  recommendations,
  crosschecks,
  hrefFor,
  chatHref,
}: {
  plan: CatchupPlan;
  recommendations: Recommendation[];
  crosschecks: StoredCrosscheck[];
  hrefFor: Record<string, string>;
  chatHref: string;
}) {
  const where = (h: string) => hrefFor[h] ?? h;
  const ask = (prompt: string) => `${chatHref}?prompt=${encodeURIComponent(prompt)}`;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Contabilidad al día"
        subtitle="Lo que falta para tener los libros al día, en el orden en que conviene hacerlo."
        icon={<ListChecks className="h-5 w-5" aria-hidden />}
      />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Panel className="space-y-2 px-5 py-4">
          <p className="text-xs font-semibold text-ink-muted">Al día</p>
          <p className="text-3xl font-extrabold tabular-nums text-ink">{plan.percent} %</p>
          <div
            className="h-2 overflow-hidden rounded-pill bg-surface-2"
            role="progressbar"
            aria-valuenow={plan.percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Contabilidad al día"
          >
            <div className="h-full rounded-pill bg-primary" style={{ width: `${plan.percent}%` }} />
          </div>
        </Panel>
        <Panel className="space-y-1 px-5 py-4">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-ink-muted">
            <Lock className="h-3.5 w-3.5" aria-hidden /> Cerrada hasta
          </p>
          <p className="text-lg font-extrabold text-ink">
            {plan.closedThrough ? dayText(plan.closedThrough) : 'Ningún mes cerrado'}
          </p>
        </Panel>
        <Panel className="space-y-1 px-5 py-4">
          <p className="text-xs font-semibold text-ink-muted">Extractos del banco hasta</p>
          <p className="text-lg font-extrabold text-ink">
            {plan.reconciledThrough ? dayText(plan.reconciledThrough) : 'Sin extractos'}
          </p>
        </Panel>
        <Panel className="space-y-1 px-5 py-4">
          <p className="text-xs font-semibold text-ink-muted">Plata en juego</p>
          <p className="text-lg font-extrabold tabular-nums text-ink">
            {plan.moneyAtStake > 0 ? pesos(plan.moneyAtStake) : 'Nada pendiente'}
          </p>
        </Panel>
      </div>

      <section aria-labelledby="pasos" className="space-y-3">
        <h2 id="pasos" className="text-base font-extrabold text-ink">
          Qué hacer, en orden
        </h2>
        {plan.steps.length === 0 ? (
          <Panel className="flex items-center gap-3 px-5 py-4 text-sm text-ink">
            <CheckCircle2 className="h-5 w-5 text-emerald" aria-hidden />
            No hay nada pendiente de lo que Cortex puede revisar.
          </Panel>
        ) : (
          <ol className="space-y-3">
            {plan.steps.map((s) => (
              <li key={`${s.key}:${s.order}`}>
                <Panel className="space-y-3 px-5 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-pill bg-primary-soft text-xs font-extrabold text-primary-ink">
                        {s.order}
                      </span>
                      <div className="min-w-0">
                        <p className="text-base font-extrabold text-ink">{s.title}</p>
                        <p className="mt-1 text-sm leading-relaxed text-ink-muted">{s.why}</p>
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <span className={statusPill(SEVERITY[s.severity].tone)}>
                        {SEVERITY[s.severity].label}
                      </span>
                      <span className={statusPill('neutral')}>
                        {s.count.toLocaleString('es-CO')} {s.count === 1 ? 'caso' : 'casos'}
                      </span>
                      {s.amount ? <span className={statusPill('neutral')}>{pesos(s.amount)}</span> : null}
                    </div>
                  </div>
                  <p className="rounded-sm bg-surface-2 px-3 py-2 text-sm text-ink">
                    <span className="font-semibold">Recomendación:</span> {s.recommendation}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={where(s.href)} className={pillPrimary}>
                      Resolverlo aquí
                    </Link>
                    {s.prompt ? (
                      <Link href={ask(s.prompt)} className={pillLink}>
                        <MessageSquare className="h-3.5 w-3.5" aria-hidden />
                        {s.action ? s.action.label : 'Hacerlo con Cortex'}
                      </Link>
                    ) : null}
                  </div>
                </Panel>
              </li>
            ))}
          </ol>
        )}
        {plan.unreadable.length > 0 ? (
          <p className="flex items-start gap-2 rounded-sm bg-surface-2 px-4 py-3 text-xs text-ink-muted">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber" aria-hidden />
            <span>
              No pude leer: {plan.unreadable.map((u) => u.label.toLowerCase()).join('; ')}. No lo
              conté como resuelto. Recarga la página en un momento.
            </span>
          </p>
        ) : null}
        {plan.done.length > 0 ? (
          <details className="text-sm text-ink-muted">
            <summary className="cursor-pointer font-semibold text-ink">
              Ya está al día ({plan.done.length})
            </summary>
            <ul className="mt-2 space-y-1">
              {plan.done.map((d, i) => (
                <li key={`${d.key}:${i}`} className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald" aria-hidden /> {d.label}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </section>

      <section id="cuadre" aria-labelledby="cuadre-titulo" className="scroll-mt-20 space-y-3">
        <h2 id="cuadre-titulo" className="flex items-center gap-2 text-base font-extrabold text-ink">
          <Scale className="h-4 w-4" aria-hidden /> Cortex contra el programa contable
        </h2>
        {crosschecks.length === 0 ? (
          <Panel className="px-5 py-4 text-sm text-ink-muted">
            Todavía no hay un cuadre guardado. Se hace solo cada día, después de sincronizar el
            programa contable.
          </Panel>
        ) : (
          crosschecks.map((c) => (
            <Panel key={c.provider} className="space-y-3 px-5 py-4">
              <p className="text-xs text-ink-muted">
                {c.provider.charAt(0).toUpperCase() + c.provider.slice(1)} · revisado el{' '}
                {dayText(c.runOn)} · {c.summary.over}{' '}
                {c.summary.over === 1 ? 'diferencia' : 'diferencias'}
                {c.summary.unavailable ? `, ${c.summary.unavailable} no disponibles` : ''}
              </p>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[34rem] text-sm">
                  <thead>
                    <tr className="text-left text-xs text-ink-muted">
                      <th className="py-1 pr-3 font-semibold">Qué</th>
                      <th className="py-1 pr-3 font-semibold">Periodo</th>
                      <th className="py-1 pr-3 text-right font-semibold">Cortex</th>
                      <th className="py-1 pr-3 text-right font-semibold">Programa</th>
                      <th className="py-1 text-right font-semibold">Diferencia</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.rows.map((r) => (
                      <tr key={`${r.kind}:${r.period}`} className="border-t border-border">
                        <td className="py-1.5 pr-3 text-ink">{KIND_LABEL[r.kind] ?? r.kind}</td>
                        <td className="py-1.5 pr-3 text-ink-muted">{periodText(r.period)}</td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">
                          {r.cortex === null ? '—' : pesos(r.cortex)}
                        </td>
                        <td className="py-1.5 pr-3 text-right tabular-nums">
                          {r.program === null ? 'No disponible' : pesos(r.program)}
                        </td>
                        <td className="py-1.5 text-right">
                          {r.status === 'no_disponible' ? (
                            <span title={r.note} className={statusPill('neutral')}>
                              No disponible
                            </span>
                          ) : r.status === 'ok' ? (
                            <span className={statusPill('emerald')}>Cuadra</span>
                          ) : (
                            <span title={r.note} className={statusPill('rose')}>
                              {(r.diff ?? 0) > 0 ? '+' : ''}
                              {pesos(r.diff ?? 0)}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-ink-muted">
                Cartera y por pagar se comparan con el saldo del programa; ventas y compras, con lo
                movido en el mes y una tolerancia mayor, porque el programa registra neto de
                retenciones. Lo que el programa no entrega se muestra como «No disponible», nunca
                como cero.
              </p>
            </Panel>
          ))
        )}
      </section>

      <section id="recomendaciones" aria-labelledby="recs" className="scroll-mt-20 space-y-3">
        <h2 id="recs" className="text-base font-extrabold text-ink">
          Recomendaciones
        </h2>
        {recommendations.length === 0 ? (
          <Panel className="px-5 py-4 text-sm text-ink-muted">
            Con los datos de hoy no hay nada que recomendar: ni cartera concentrada, ni gastos sin
            soporte, ni impuestos o pagos por vencer esta semana.
          </Panel>
        ) : (
          <ul className="space-y-3">
            {recommendations.map((r) => (
              <li key={r.key}>
                <Panel className="space-y-2 px-5 py-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="text-sm font-extrabold text-ink">{r.title}</p>
                    <span className={statusPill(REC_TONE[r.tone])}>
                      {r.tone === 'bad' ? 'Urgente' : r.tone === 'warn' ? 'Atender' : 'Aviso'}
                    </span>
                  </div>
                  <p className="text-sm leading-relaxed text-ink-muted">{r.detail}</p>
                  <p className="text-xs text-ink-faint">Sale de: {r.source}.</p>
                  <Link href={where(r.href)} className={pillLink}>
                    Verlo
                  </Link>
                </Panel>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
