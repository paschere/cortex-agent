'use server';

import { requireSession } from '@/lib/session';
import { getOrgScopedClient } from '@/lib/supabase/service';
import {
  bogotaToday,
  dismissFinding,
  isCompanyManager,
  writeAuditEvent,
} from '@cortex/agent-tools';
import { NotFoundError, type UUID, ValidationError } from '@cortex/core';
import { revalidatePath } from 'next/cache';
import type { ActionResult } from './_components/types';

/**
 * «No es problema» sobre un hallazgo del revisor contable (0251). Silenciar
 * esconde un aviso para todos y para siempre, así que sólo lo hace quien
 * administra la empresa y queda en la auditoría.
 */
export async function dismissReviewFinding(input: { key: string }): Promise<ActionResult> {
  const user = await requireSession();
  const db = getOrgScopedClient(user.organization.id);
  const started = performance.now();
  try {
    if (!(await isCompanyManager(db, user.id)))
      return { ok: false, error: 'Sólo quien administra la empresa silencia hallazgos.' };
    const key = String(input.key ?? '').trim();
    if (key.length < 3 || key.length > 400) return { ok: false, error: 'Hallazgo no válido.' };
    const finding = await dismissFinding(db, { key, userId: user.id, today: bogotaToday() });
    await writeAuditEvent({
      db,
      userId: user.id as UUID,
      toolId: 'reviewer.dismiss',
      input: { key, action: 'dismiss' },
      status: 'ok',
      latencyMs: Math.round(performance.now() - started),
      surface: 'web',
      decision: 'confirmed',
      metadata: { rule: finding.rule, title: finding.title },
    });
    revalidatePath('/payments');
    return { ok: true, note: `Listo: «${finding.title}» no vuelve a salir.` };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof ValidationError || err instanceof NotFoundError
          ? err.message
          : 'No se pudo guardar.',
    };
  }
}
