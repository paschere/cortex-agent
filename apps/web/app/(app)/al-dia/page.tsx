import { CatchupScreen } from '@/components/al-dia/CatchupScreen';
import { requireSession } from '@/lib/session';
import { getOrgScopedClient } from '@/lib/supabase/service';
import { workspaceHref } from '@/lib/workspace-context';
import { bogotaToday, listCrosschecks, readCatchup } from '@cortex/agent-tools';

export const dynamic = 'force-dynamic';

/**
 * PONER LA CONTABILIDAD AL DÍA (0255). La lista ordenada de lo que falta para
 * tener los libros al día —con cuántos casos, cuánta plata y qué hacer en cada
 * uno—, el cuadre diario de Cortex contra el programa contable y las
 * recomendaciones que salen de los datos. Sólo lee: cada paso lleva a la
 * pantalla donde se resuelve.
 */
export default async function CatchupPage() {
  const user = await requireSession();
  const db = getOrgScopedClient(user.organization.id);
  const today = bogotaToday();
  const [result, crosschecks] = await Promise.all([
    readCatchup(db, { today }),
    listCrosschecks(db).catch(() => []),
  ]);
  const href = (path: string) => workspaceHref(user.organization.id, path);
  return (
    <div className="mx-auto max-w-[1100px] px-4 py-6 sm:px-6 sm:py-8">
      <CatchupScreen
        plan={result.plan}
        recommendations={result.recommendations}
        crosschecks={crosschecks}
        hrefFor={Object.fromEntries(
          [
            ...result.plan.steps.map((s) => s.href),
            ...result.recommendations.map((r) => r.href),
          ].map((h) => [h, href(h)]),
        )}
        chatHref={href('/chat')}
      />
    </div>
  );
}
