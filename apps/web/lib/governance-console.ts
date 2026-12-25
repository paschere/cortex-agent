import 'server-only';
import { mustReadList } from '@/lib/supabase/read';
import { getOrgScopedClient } from '@/lib/supabase/service';
import {
  type FamilyRule,
  type Governance,
  type PastCall,
  type PauseMode,
  classify,
  familyOf,
  governanceFromRows,
  listTools,
  rehearseGovernance,
} from '@cortex/agent-tools';
import { CAPABILITY_GROUPS, GROUP_ORDER, groupOfFamily } from './tool-taxonomy';

/**
 * LA CONSOLA DE GOBIERNO: lo que la pantalla necesita leer, en un solo lugar.
 * Todo se lee con el cliente del espacio (RLS), nunca entre empresas.
 */

export const WINDOW_DAYS = 30;
const MAX_CALLS = 20_000;

export interface GroupState {
  id: string;
  name: string;
  blurb: string;
  families: string[];
  /** La regla del grupo, o 'mixed' si sus áreas tienen reglas distintas. */
  rule: FamilyRule | 'normal' | 'mixed';
  /** Lo que Cortex hizo en este grupo en la ventana. */
  calls: number;
  changes: number;
}

export interface GovernanceSnapshot {
  governance: Governance;
  updatedAt: string | null;
  totals: {
    calls: number;
    changes: number;
    blocked: number;
    askedAndApproved: number;
    withoutAsking: number;
    people: number;
  };
  groups: GroupState[];
}

let blastCache: Map<string, ReturnType<typeof classify>['blastRadius']> | null = null;

/** Qué tan lejos llega cada herramienta, sin mirar su entrada (que no se guarda). */
function blastOf(toolId: string) {
  blastCache ??= new Map();
  let b = blastCache.get(toolId);
  if (!b) {
    b = classify({ tool: { id: toolId }, input: {} }).blastRadius;
    blastCache.set(toolId, b);
  }
  return b;
}

/** Las áreas que existen, agrupadas como las ve una persona. */
function familiesByGroup(): Map<string, string[]> {
  const out = new Map<string, Set<string>>();
  for (const t of listTools()) {
    const fam = familyOf(t.id);
    if (fam.includes(':')) continue; // servidores MCP de cada empresa: no son un área fija
    const g = groupOfFamily(fam);
    if (g === 'mcp') continue;
    if (!out.has(g)) out.set(g, new Set());
    out.get(g)?.add(fam);
  }
  return new Map([...out.entries()].map(([g, s]) => [g, [...s].sort()]));
}

async function loadCalls(
  organizationId: string,
  since: Date,
): Promise<PastCall[] & { people?: number }> {
  const db = getOrgScopedClient(organizationId);
  const { data, error } = await db
    .from('audit_events')
    .select('tool_id, decision, user_id')
    .gte('created_at', since.toISOString())
    .order('created_at', { ascending: false })
    .limit(MAX_CALLS);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as Array<{
    tool_id: string;
    decision: string | null;
    user_id: string | null;
  }>;
  // `__agent_turn` y similares son marcas internas del turno, no herramientas.
  const calls = rows
    .filter((r) => !r.tool_id.startsWith('__'))
    .map((r) => ({
      toolId: r.tool_id,
      family: familyOf(r.tool_id),
      blastRadius: blastOf(r.tool_id),
      decision: r.decision,
    })) as PastCall[] & { people?: number };
  calls.people = new Set(rows.map((r) => r.user_id).filter(Boolean)).size;
  return calls;
}

export async function loadGovernanceRows(organizationId: string) {
  const db = getOrgScopedClient(organizationId);
  const data = mustReadList(
    await db
      .from('security_policies')
      .select('key, value, updated_at')
      .in('key', ['pause', 'family_rules']),
    'las reglas de gobierno de este espacio',
  );
  const rows = data as Array<{ key: string; value: unknown; updated_at: string | null }>;
  return {
    governance: governanceFromRows(rows),
    updatedAt:
      rows
        .map((r) => r.updated_at)
        .filter(Boolean)
        .sort()
        .at(-1) ?? null,
  };
}

export async function governanceSnapshot(organizationId: string): Promise<GovernanceSnapshot> {
  const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000);
  const [{ governance, updatedAt }, calls] = await Promise.all([
    loadGovernanceRows(organizationId),
    loadCalls(organizationId, since),
  ]);
  const perFamily = new Map<string, { calls: number; changes: number }>();
  let changes = 0;
  for (const c of calls) {
    const f = perFamily.get(c.family) ?? { calls: 0, changes: 0 };
    f.calls++;
    if (c.blastRadius !== 'read') {
      f.changes++;
      changes++;
    }
    perFamily.set(c.family, f);
  }
  const byGroup = familiesByGroup();
  const groups: GroupState[] = GROUP_ORDER.filter((id) => byGroup.has(id)).map((id) => {
    const meta = CAPABILITY_GROUPS.find((g) => g.id === id);
    const families = byGroup.get(id) ?? [];
    const rules = new Set(families.map((f) => governance.families[f] ?? 'normal'));
    const sum = families.reduce(
      (a, f) => {
        const s = perFamily.get(f);
        return { calls: a.calls + (s?.calls ?? 0), changes: a.changes + (s?.changes ?? 0) };
      },
      { calls: 0, changes: 0 },
    );
    return {
      id,
      name: meta?.name ?? id,
      blurb: meta?.blurb ?? '',
      families,
      rule: rules.size === 1 ? ([...rules][0] as GroupState['rule']) : 'mixed',
      ...sum,
    };
  });
  const count = (d: string) => calls.filter((c) => c.decision === d).length;
  return {
    governance,
    updatedAt,
    totals: {
      calls: calls.length,
      changes,
      blocked: count('blocked'),
      askedAndApproved: count('confirmed'),
      withoutAsking: count('delegated'),
      people: calls.people ?? 0,
    },
    groups,
  };
}

/** Las reglas por área a partir de lo que se eligió por grupo. */
export function rulesFromGroups(
  choice: Record<string, FamilyRule | 'normal'>,
  current: Record<string, FamilyRule>,
): Record<string, FamilyRule> {
  const byGroup = familiesByGroup();
  const out: Record<string, FamilyRule> = { ...current };
  for (const [group, rule] of Object.entries(choice)) {
    for (const fam of byGroup.get(group) ?? []) {
      if (rule === 'normal') delete out[fam];
      else out[fam] = rule;
    }
  }
  return out;
}

export async function rehearseProposal(organizationId: string, proposal: Governance) {
  const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000);
  return rehearseGovernance(proposal, await loadCalls(organizationId, since));
}

export type { FamilyRule, PauseMode };
