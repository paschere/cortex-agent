import { ReportDownload } from '@/components/accounting/ReportDownload';
import { ReportShelf } from '@/components/accounting/ReportShelf';
import { PageHeader } from '@/components/ui/page-header';
import { Banknote } from 'lucide-react';
import { notFound } from 'next/navigation';

/**
 * EL ESTANTE DE REPORTES CONTABLES, SIN SESIÓN. SÓLO EN DESARROLLO.
 *
 * /reports pide sesión; aquí se pinta el mismo `ReportShelf` y la cabecera de
 * Cartera con sus botones de descarga. Los enlaces apuntan a las rutas reales
 * (que sí piden sesión). `?modo=oscuro`, `?lector=1` (alguien que no administra).
 * En producción responde 404.
 */
export const dynamic = 'force-dynamic';

export default async function ReportShelfShowcase({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.NODE_ENV === 'production') notFound();
  const q = await searchParams;
  return (
    <div
      data-theme={q.modo === 'oscuro' ? 'dark' : 'light'}
      className="min-h-screen bg-canvas px-4 py-8 text-ink sm:px-8"
    >
      <div className="mx-auto max-w-6xl">
        <PageHeader
          title="Cartera y pagos"
          subtitle="Quién te debe, cuánto está vencido y qué se espera cobrar."
          icon={<Banknote className="h-5 w-5" aria-hidden />}
          actions={<ReportDownload report="cartera" workspaceId="demo" />}
        />
        <ReportShelf
          workspaceId="demo"
          chatHref="/chat?workspace=demo"
          canSend={q.lector !== '1'}
          periodLabel="diciembre de 2026"
        />
      </div>
    </div>
  );
}
