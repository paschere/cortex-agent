'use server';

import { requireSession } from '@/lib/session';
import { getOrgScopedClient } from '@/lib/supabase/service';
import {
  isCompanyManager,
  resolveReview,
  scanInvoiceDuplicates,
  writeAuditEvent,
} from '@cortex/agent-tools';
import { NotFoundError, type UUID, ValidationError } from '@cortex/core';
import { revalidatePath } from 'next/cache';
import type { ActionResult } from './_components/types';

/**
 * Lo que la cola de posibles duplicados (0249) puede escribir: decir si dos
 * registros son el mismo hecho, y volver a buscar. Decidir cambia cifras
 * (cartera, libro de plata), así que sólo lo hace quien administra la empresa
 * y queda en la auditoría con su nombre.
 */

const PATH = '/payments';

function describe(err: unknown, fallback: string): string {
  return err instanceof ValidationError || err instanceof NotFoundError ? err.message : fallback;
}

export async function decideDuplicate(input: {
  id: string;
  decision: 'same' | 'different';
}): Promise<ActionResult> {
  const user = await requireSession();
  const db = getOrgScopedClient(user.organization.id);
  const started = performance.now();
  try {
    if (!(await isCompanyManager(db, user.id)))
      return { ok: false, error: 'Sólo quien administra la empresa decide sobre duplicados.' };
    if (input.decision !== 'same' && input.decision !== 'different')
      return { ok: false, error: 'Decisión no válida.' };
    const review = await resolveReview(db, {
      id: input.id,
      decision: input.decision,
      userId: user.id,
    });
    await writeAuditEvent({
      db,
      userId: user.id as UUID,
      toolId: 'duplicates.resolve',
      input: { id: review.id, decision: input.decision },
      status: 'ok',
      latencyMs: Math.round(performance.now() - started),
      surface: 'web',
      decision: 'confirmed',
      metadata: {
        left: `${review.left.origin} ${review.left.number ?? ''}`.trim(),
        right: `${review.right.origin} ${review.right.number ?? ''}`.trim(),
      },
    });
    revalidatePath(PATH);
    return {
      ok: true,
      note:
        input.decision === 'same'
          ? 'Listo: cuentan una sola vez. Los dos registros siguen guardados.'
          : 'Listo: son dos y cuentan las dos. Cortex no las vuelve a unir.',
    };
  } catch (err) {
    return { ok: false, error: describe(err, 'No se pudo guardar la decisión.') };
  }
}

export async function rescanDuplicates(): Promise<ActionResult> {
  const user = await requireSession();
  const db = getOrgScopedClient(user.organization.id);
  try {
    const result = await scanInvoiceDuplicates(db);
    revalidatePath(PATH);
    return {
      ok: true,
      note:
        result.added > 0
          ? `Comparé ${result.scanned.toLocaleString('es-CO')} documentos y encontré ${result.added} ${result.added === 1 ? 'par nuevo' : 'pares nuevos'} por revisar.`
          : `Comparé ${result.scanned.toLocaleString('es-CO')} facturas, facturas de proveedor y notas crédito de todas las fuentes: nada nuevo por revisar.`,
    };
  } catch (err) {
    return { ok: false, error: describe(err, 'No se pudo volver a buscar.') };
  }
}
