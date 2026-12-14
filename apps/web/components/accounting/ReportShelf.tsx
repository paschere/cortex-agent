import { clsx } from 'clsx';
import { FileDown, Sheet } from 'lucide-react';
import { ReportDownload } from './ReportDownload';
import { SendReport } from './SendReport';
import { REPORT_IDS, REPORT_INFO, reportHref } from './report-links';

/**
 * EL ESTANTE DE REPORTES CONTABLES. El paquete completo en la ficha de tinta
 * (descargar o enviárselo al contador) y, al lado, cada reporte suelto en PDF y
 * Excel. Todo sale con las cifras de este momento.
 */
export function ReportShelf({
  workspaceId,
  chatHref,
  canSend,
  periodLabel,
}: {
  workspaceId: string;
  chatHref: string;
  /** Sólo quien administra la empresa envía por correo. */
  canSend: boolean;
  periodLabel: string;
}) {
  const singles = REPORT_IDS.filter((id) => id !== 'paquete');
  return (
    <section aria-labelledby="contables-title" id="contables" className="scroll-mt-6">
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        <div className="flex flex-col rounded-[30px] bg-neutral-950 p-6 text-white sm:p-7">
          <p className="text-xs font-semibold text-white/60">Contabilidad · {periodLabel}</p>
          <h2
            id="contables-title"
            className="font-display mt-2 text-[30px] leading-[1.05] text-white sm:text-[34px]"
          >
            Paquete contable
          </h2>
          <p className="mt-3 max-w-md text-sm leading-relaxed text-white/70">
            {REPORT_INFO.paquete.blurb} Lo que pide cada mes el contador, un socio o el banco, en un
            solo PDF.
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            <ReportDownload report="paquete" workspaceId={workspaceId} onDark />
          </div>
          <div className="mt-6 border-t border-white/10 pt-5">
            {canSend ? (
              <SendReport chatHref={chatHref} />
            ) : (
              <p className="text-xs leading-relaxed text-white/60">
                Enviarlo por correo es de quien administra la empresa. Tú puedes descargarlo.
              </p>
            )}
          </div>
        </div>

        <ul className="stagger-rise grid content-start gap-3 sm:grid-cols-2">
          {singles.map((id, i) => (
            <li
              key={id}
              className={clsx(
                // El último, si queda solo en su fila, la ocupa entera.
                i === singles.length - 1 && singles.length % 2 === 1 && 'sm:col-span-2',
                'flex flex-col gap-3 rounded-[22px] bg-surface p-5 shadow-card transition-transform duration-200 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0',
              )}
            >
              <div>
                <h3 className="font-display text-[17px] leading-tight text-ink">
                  {REPORT_INFO[id].title}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                  {REPORT_INFO[id].blurb}
                </p>
              </div>
              <div className="mt-auto flex flex-wrap gap-2">
                <a
                  href={reportHref(id, 'pdf', workspaceId)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-pill bg-ink px-3.5 text-xs font-semibold text-canvas transition-transform duration-150 hover:-translate-y-px active:scale-[0.97] motion-reduce:transition-none motion-reduce:hover:translate-y-0"
                >
                  <FileDown className="h-3.5 w-3.5" aria-hidden /> PDF
                </a>
                <a
                  href={reportHref(id, 'xlsx', workspaceId)}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-pill bg-canvas px-3.5 text-xs font-semibold text-ink transition-colors hover:bg-surface-2"
                >
                  <Sheet className="h-3.5 w-3.5" aria-hidden /> Excel
                </a>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
