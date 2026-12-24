import 'server-only';
import { decideApproval, runApprovedAction } from '@/lib/approvals/decide';
import { decideAutopilotItem } from '@/lib/autopilot/server';
import { recordApprovalDecision } from '@/lib/background-tasks/resume';
import { getOrgScopedClient } from '@/lib/supabase/service';
import {
  type AutopilotItemRow,
  type CommandDeps,
  type CommandOutcome,
  type PendingDecision,
  bogotaToday,
  buildMyDay,
  describePendingCall,
  getTool,
  isCompanyManager,
  itemFingerprint,
  loadMyDayInput,
  parseWhatsappCommand,
  readJobFunction,
  runWhatsappCommand,
  typedAmount,
} from '@cortex/agent-tools';
import { logger } from '@cortex/core';

/**
 * Los comandos cortos de WhatsApp (menú, mi día, pendientes, aprobar/rechazar
 * con código, registrar), conectados a la base. La lógica vive en
 * `packages/agent-tools/src/whatsapp/commands.ts`; aquí sólo se dice DE DÓNDE
 * sale lo pendiente y POR DÓNDE se decide: por los mismos caminos que los
 * botones de la web (`decideApproval` + `runApprovedAction` para lo parado, y
 * `decideAutopilotItem` para el piloto). No hay un tercer camino.
 */

/** Del piloto, sólo lo que se aprueba con un clic: con herramienta y sin ser un correo a un cliente. */
const AUTOPILOT_WINDOW_DAYS = 8;

async function listPendingFor(
  organizationId: string,
  userId: string,
  manager: boolean,
): Promise<PendingDecision[]> {
  const db = getOrgScopedClient(organizationId);
  const nowIso = new Date().toISOString();
  const out: PendingDecision[] = [];

  const staged = await db
    .from('mcp_pending_actions')
    .select('id, tool_id, input, created_at, expires_at, staged_via')
    .eq('user_id', userId)
    .is('decision', null)
    .gt('expires_at', nowIso)
    .order('created_at', { ascending: false })
    .limit(25);
  if (!staged.error) {
    for (const r of (staged.data ?? []) as Array<{
      id: string;
      tool_id: string;
      input: unknown;
      created_at: string;
      expires_at: string;
      staged_via: string | null;
    }>) {
      // Las activaciones tienen su propia verificación: nunca por un botón genérico.
      if (r.staged_via === 'activation') continue;
      out.push({
        source: 'approval',
        id: r.id,
        fingerprint: `${r.tool_id}|${r.created_at}|${r.expires_at}`,
        title: describePendingCall(r.tool_id, r.input),
        expiresAt: r.expires_at,
        amount: moneyOf(r.tool_id, r.input),
      });
    }
  }

  if (manager) {
    const since = new Date(Date.now() - AUTOPILOT_WINDOW_DAYS * 86_400_000).toISOString();
    const items = await db
      .from('autopilot_items')
      .select('id, title, tool_id, tool_input, action_id, effect, dedupe_key')
      .eq('status', 'asked')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(25);
    if (!items.error) {
      for (const r of (items.data ?? []) as Array<
        Pick<AutopilotItemRow, 'id' | 'title' | 'tool_id' | 'tool_input' | 'action_id' | 'effect'>
      >) {
        if (!r.tool_id || r.action_id || r.effect === 'external_message') continue;
        out.push({
          source: 'autopilot',
          id: r.id,
          fingerprint: itemFingerprint(r),
          title: r.title,
          amount: moneyOf(r.tool_id, r.tool_input),
        });
      }
    }
  }
  return out;
}

/**
 * La plata que mueve una llamada, sólo si la herramienta la declara y llegó
 * como número (la misma lectura estricta de los mandatos). Si no, null: el
 * comando no inventa un monto, y sin monto no pide el «sí».
 */
function moneyOf(toolId: string, input: unknown): PendingDecision['amount'] {
  const read = typedAmount(input, getTool(toolId)?.declaredAmount);
  return read ? { value: read.amount, currency: read.currency } : null;
}

async function decideFor(
  organizationId: string,
  userId: string,
  item: PendingDecision,
  decision: 'approve' | 'decline',
): Promise<{ ok: boolean; message: string }> {
  if (item.source === 'autopilot') {
    const r = await decideAutopilotItem({
      organizationId,
      userId,
      itemId: item.id,
      decision: decision === 'approve' ? 'approve' : 'dismiss',
      contentHash: item.fingerprint,
    });
    if (!r.ok) return { ok: false, message: r.message };
    return r.status === 'failed'
      ? { ok: false, message: r.message }
      : { ok: true, message: r.message };
  }

  const outcome = await decideApproval({
    organizationId,
    approvalId: item.id,
    userId,
    decision: decision === 'approve' ? 'approved' : 'declined',
    via: 'whatsapp',
  });
  switch (outcome.status) {
    case 'unknown':
    case 'not_yours':
      return { ok: false, message: 'Eso ya no está.' };
    case 'expired':
      return {
        ok: false,
        message: 'Se venció antes de decidirlo; no se hizo nada. Pídemelo de nuevo.',
      };
    case 'already_decided':
      return { ok: false, message: 'Ya estaba decidido.' };
    case 'claimed':
      break;
  }
  if (decision === 'decline') {
    await recordApprovalDecision({ organizationId, approvalId: item.id, decision: 'declined' });
    return { ok: true, message: 'No se hizo nada.' };
  }
  const run = await runApprovedAction(outcome.action);
  await recordApprovalDecision({
    organizationId,
    approvalId: item.id,
    decision: 'approved',
    ok: run.ok,
    ...(run.ok ? {} : { note: run.message.slice(0, 200) }),
  });
  return run.ok ? { ok: true, message: 'Hecho.' } : { ok: false, message: run.message };
}

/**
 * Si el texto es un comando, lo contesta; si no, devuelve el texto que sigue
 * al agente (igual, o reescrito para «registrar …»). Un fallo aquí nunca deja
 * el mensaje sin contestar: se sigue con la conversación normal.
 */
export async function tryWhatsappCommand(input: {
  organizationId: string;
  userId: string;
  firstName: string | null;
  text: string;
}): Promise<CommandOutcome> {
  if (!parseWhatsappCommand(input.text)) return { handled: false, userText: input.text };
  try {
    const db = getOrgScopedClient(input.organizationId);
    const today = bogotaToday();
    const [manager, jobFunction] = await Promise.all([
      isCompanyManager(db, input.userId).catch(() => false),
      readJobFunction(db, input.userId).catch(() => null),
    ]);
    const deps: CommandDeps = {
      listPending: () => listPendingFor(input.organizationId, input.userId, manager),
      decide: (item, decision) => decideFor(input.organizationId, input.userId, item, decision),
      myDay: async () => {
        const data = await loadMyDayInput(db, {
          userId: input.userId,
          today,
          firstName: input.firstName,
          seesCompanyMoney: manager,
        });
        const day = buildMyDay(data);
        return `*${day.title}*\n\n${day.body}`;
      },
    };
    return await runWhatsappCommand(deps, input.text, {
      day: today,
      jobFunction,
      firstName: input.firstName,
    });
  } catch (err) {
    logger.warn(`whatsapp: command skipped — ${(err as Error).message ?? 'unknown'}`);
    return { handled: false, userText: input.text };
  }
}
