import { clsx } from 'clsx';
import { FileDown, Sheet } from 'lucide-react';
import { type ReportId, reportHref } from './report-links';

/**
 * «PDF» y «Excel» de un reporte contable, para la cabecera de una pantalla
 * (Cartera, Por pagar, Estados). Enlaces de verdad: bajan el archivo con las
 * cifras de este momento.
 */
export function ReportDownload({
  report,
  workspaceId,
  onDark = false,
}: {
  report: ReportId;
  workspaceId: string;
  onDark?: boolean;
}) {
  const base =
    'inline-flex min-h-10 items-center gap-1.5 rounded-pill px-4 text-sm font-semibold transition-transform duration-150 hover:-translate-y-px active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 motion-reduce:transition-none motion-reduce:hover:translate-y-0';
  return (
    <>
      <a
        href={reportHref(report, 'pdf', workspaceId)}
        className={clsx(base, onDark ? 'bg-white text-neutral-950' : 'bg-ink text-canvas')}
      >
        <FileDown className="h-4 w-4" aria-hidden /> Descargar PDF
      </a>
      <a
        href={reportHref(report, 'xlsx', workspaceId)}
        className={clsx(
          base,
          onDark ? 'bg-white/10 text-white' : 'bg-surface text-ink shadow-card',
        )}
      >
        <Sheet className="h-4 w-4" aria-hidden /> Excel
      </a>
    </>
  );
}
