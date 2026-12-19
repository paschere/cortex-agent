'use server';

/**
 * Lo que cambia la consola de gobierno. Cada acción vuelve a comprobar que quien
 * la pide administra la empresa; la empresa sale de la sesión. Los cambios
 * quedan en `security_policies` (claves `pause` y `family_rules`) y se aplican
 * en menos de un minuto (el caché de políticas dura 60 s por servidor).
 */

import {
  type FamilyRule,
  type PauseMode,
  loadGovernanceRows,
  rehearseProposal,
  rulesFromGroups,
} from '@/lib/governance-console';
import { requireSession } from '@/lib/session';
import { getOrgScopedClient } from '@/lib/supabase/service';
import { type GovernanceRehearsal, resetPolicyCache, writeAuditEvent } from '@cortex/agent-tools';
import { revalidatePath } from 'next/cache';

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
type GroupChoice = Record<string, FamilyRule | 'normal'>;

const PAUSES: PauseMode[] = ['none', 'actions', 'all'];
const CHOICES = ['normal', 'off', 'read', 'ask'];

async function admin() {
  const user = await requireSession();
  if (user.role !== 'org_admin')
    throw new Error('Solo quien administra la empresa puede cambiar el gobierno de Cortex.');
  return user;
}

function cleanChoice(choice: GroupChoice): GroupChoice {
  const out: GroupChoice = {};
  for (const [g, r] of Object.entries(choice ?? {}))
    if (/^[a-z0-9_-]+$/i.test(g) && CHOICES.includes(r)) out[g] = r;
  return out;
}

async function save(
  user: Awaited<ReturnType<typeof admin>>,
  key: 'pause' | 'family_rules',
  value: unknown,
  summary: string,
) {
  const db = getOrgScopedClient(user.organization.id);
  const { error } = await db
    .from('security_policies')
    .upsert(
      { key, value, updated_by: user.id, updated_at: new Date().toISOString() },
      { onConflict: 'organization_id,key' },
    );
  if (error) throw new Error('No se pudo guardar. Inténtalo de nuevo.');
  resetPolicyCache();
  // Queda en la auditoría como cualquier otra cosa que cambie cómo actúa Cortex.
  await writeAuditEvent({
    db,
    userId: user.id,
    toolId: `security.governance_${key}`,
    input: value,
    status: 'ok',
    latencyMs: 0,
    surface: 'web',
    metadata: { summary },
  });
  revalidatePath('/admin/gobierno');
}

const PAUSE_SUMMARY: Record<PauseMode, string> = {
  none: 'Cortex volvió a trabajar normal',
  actions: 'Cortex quedó en solo consulta',
  all: 'Cortex quedó en pausa total',
};

export async function setPauseAction(mode: PauseMode): Promise<Result> {
  try {
    const user = await admin();
    if (!PAUSES.includes(mode)) throw new Error('No se entiende esa opción.');
    await save(user, 'pause', mode, PAUSE_SUMMARY[mode]);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'No se pudo cambiar.' };
  }
}

/** Qué habría pasado en los últimos 30 días con estas reglas, antes de guardarlas. */
export async function rehearseAction(
  choice: GroupChoice,
  pause: PauseMode,
): Promise<Result<{ rehearsal: GovernanceRehearsal }>> {
  try {
    const user = await admin();
    const { governance } = await loadGovernanceRows(user.organization.id);
    const families = rulesFromGroups(cleanChoice(choice), governance.families);
    const rehearsal = await rehearseProposal(user.organization.id, {
      pause: PAUSES.includes(pause) ? pause : 'none',
      families,
    });
    return { ok: true, rehearsal };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'No se pudo ensayar.' };
  }
}

export async function saveRulesAction(choice: GroupChoice): Promise<Result> {
  try {
    const user = await admin();
    const clean = cleanChoice(choice);
    const { governance } = await loadGovernanceRows(user.organization.id);
    const families = rulesFromGroups(clean, governance.families);
    await save(
      user,
      'family_rules',
      families,
      `Reglas por área: ${Object.entries(clean)
        .map(([g, r]) => `${g}=${r}`)
        .join(', ')}`,
    );
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'No se pudo guardar.' };
  }
}
