import 'server-only';
import { buildToolContext } from '@/lib/agent';
import { listMemberships } from '@/lib/organization';
import { resolveSessionDirectory } from '@/lib/session-directory';
import { getOrgScopedClient } from '@/lib/supabase/service';
import { deniedToolPatterns, isToolDenied } from '@/lib/tool-access';
import { getTool, toolIdAllowed } from '@cortex/agent-tools';
import { loadAgent } from '@cortex/agents';
import { globalToolAllowed } from './scope';

export async function globalWorkspaceContext(accountId: string, organizationId: string) {
  const memberships = await listMemberships(accountId);
  const membership = memberships.find((m) => m.id === organizationId);
  if (!membership) throw new Error('Ya no tienes acceso a esta empresa.');
  // Same statement as every session: provisions only with a current membership.
  const directory = await resolveSessionDirectory(accountId, organizationId);
  if (!directory) throw new Error('No se pudo resolver tu acceso a la empresa.');
  const db = getOrgScopedClient(membership.id);
  const agent = await loadAgent(db, 'cortex');
  const ctx = buildToolContext({
    organizationId: membership.id,
    userId: directory.id,
    agentId: agent.id,
  });
  return { membership, db, agent, ctx };
}

export async function authorizedGlobalTool(
  accountId: string,
  organizationId: string,
  toolId: string,
) {
  const context = await globalWorkspaceContext(accountId, organizationId);
  if (
    !globalToolAllowed(toolId, context.membership.role) ||
    !toolIdAllowed(context.agent.allowedTools, toolId)
  )
    throw new Error('Esta herramienta no está autorizada en este espacio.');
  const denied = await deniedToolPatterns(context.db, context.ctx.userId, { failClosed: true });
  if (isToolDenied(toolId, denied))
    throw new Error('Tu equipo no tiene acceso a esta herramienta.');
  const def = getTool(toolId);
  if (!def) throw new Error('Herramienta no disponible.');
  return { ...context, def };
}
