import { chipClass } from '@/lib/status-chip';

/** Una fila de «prometido vs facturado», ya con la plata en texto. */
export interface PromisedRowView {
  key: string;
  party: string;
  state: 'al_dia' | 'falta_facturar' | 'facturado_de_mas' | 'sin_referencia';
  expected: string;
  invoiced: string;
  gap: string | null;
  sentence: string;
  lines: string[];
}

const STATE: Record<
  PromisedRowView['state'],
  { label: string; tone: 'rose' | 'amber' | 'emerald' | 'neutral' }
> = {
  falta_facturar: { label: 'Falta facturar', tone: 'amber' },
  facturado_de_mas: { label: 'Por encima de lo pactado', tone: 'rose' },
  sin_referencia: { label: 'Contrato sin fechas', tone: 'neutral' },
  al_dia: { label: 'Al día', tone: 'emerald' },
};

/**
 * Lo contratado y cotizado contra lo facturado, por cliente. Sólo muestra: las
 * facturas se atribuyen al cliente (por NIT), no a un contrato en particular.
 */
export function PromisedPanel({
  rows,
  waiting,
  partial,
}: {
  rows: PromisedRowView[];
  waiting: Array<{ label: string; party: string; total: string; days: number }>;
  partial: boolean;
}) {
  if (!rows.length)
    return (
      <div className="px-5 py-8 text-center">
        <p className="text-base font-semibold text-ink">Nada que comparar todavía</p>
        <p className="mt-1 text-sm text-ink-muted">
          Cuando haya contratos de clientes firmados con valor, o cotizaciones aceptadas, aquí se ve
          si ya se facturó lo que tocaba.
        </p>
      </div>
    );
  return (
    <div className="space-y-3">
      <p className="max-w-2xl px-2 text-sm text-ink-muted">
        Lo que se pactó con cada cliente (contratos firmados, cotizaciones aceptadas, pedidos)
        contra lo que el programa contable le ha facturado desde entonces. Las facturas se cuentan
        por cliente, no por contrato.
      </p>
      {partial ? (
        <p className="mx-2 rounded-sm bg-amber-soft px-3 py-2 text-xs text-amber">
          Hay más facturas de las que se alcanzan a leer: lo facturado puede estar corto.
        </p>
      ) : null}
      <div className="overflow-x-auto rounded-card border border-border">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-border bg-surface-2 text-left text-xs font-bold uppercase tracking-wide text-ink-faint">
              <th className="px-3 py-2">Cliente</th>
              <th className="px-3 py-2 text-right">Ya tocaba facturar</th>
              <th className="px-3 py-2 text-right">Facturado</th>
              <th className="px-3 py-2 text-right">Diferencia</th>
              <th className="px-3 py-2">Estado</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-b border-border align-top last:border-0">
                <td className="px-3 py-2.5">
                  <p className="font-semibold text-ink">{r.party}</p>
                  {r.lines.map((l) => (
                    <p key={l} className="text-xs text-ink-muted">
                      {l}
                    </p>
                  ))}
                </td>
                <td className="tabular px-3 py-2.5 text-right text-ink">{r.expected}</td>
                <td className="tabular px-3 py-2.5 text-right text-ink">{r.invoiced}</td>
                <td className="tabular px-3 py-2.5 text-right font-bold text-ink">
                  {r.gap ?? '—'}
                </td>
                <td className="px-3 py-2.5">
                  <span className={chipClass(STATE[r.state].tone)}>{STATE[r.state].label}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {waiting.length ? (
        <div className="px-2">
          <p className="text-xs font-bold uppercase tracking-wide text-ink-faint">
            Aceptadas y sin factura
          </p>
          <ul className="mt-1 space-y-0.5 text-sm text-ink">
            {waiting.map((q) => (
              <li key={q.label}>
                <span className="font-semibold">{q.label}</span> · {q.party} ·{' '}
                <span className="tabular">{q.total}</span> · hace {q.days}{' '}
                {q.days === 1 ? 'día' : 'días'}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
