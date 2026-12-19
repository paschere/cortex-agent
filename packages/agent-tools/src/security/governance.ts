/**
 * GOBIERNO DE LA IA: dos perillas que un administrador sin conocimientos técnicos
 * entiende y que se aplican antes que cualquier otra cosa.
 *
 * 1. La PAUSA de la empresa:
 *    - `actions`: Cortex sólo consulta; nada que cambie, envíe o borre.
 *    - `all`: Cortex no usa ninguna herramienta (sigue conversando).
 * 2. Lo que Cortex puede hacer POR ÁREA (familia de herramientas):
 *    - `off`: no la usa.
 *    - `read`: sólo consulta.
 *    - `ask`: pregunta antes de hacer cualquier cambio, y ningún mandato levanta
 *      esa pregunta.
 *
 * Igual que la política CEL, esta capa sólo puede QUITAR: nunca baja un
 * `confirm` ni un `block` de la doctrina. Se guarda en `security_policies`
 * (claves `pause` y `family_rules`) y viaja en la misma lectura que el resto.
 */
import type { BlastRadius } from './policy.js';

export type PauseMode = 'none' | 'actions' | 'all';
export type FamilyRule = 'off' | 'read' | 'ask';

export interface Governance {
  pause: PauseMode;
  families: Record<string, FamilyRule>;
}

export const NO_GOVERNANCE: Governance = { pause: 'none', families: {} };

/**
 * Familias que la pausa nunca apaga: son con las que un administrador revisa
 * y quita la pausa desde el chat. Las reglas por área sí pueden tocarlas.
 */
const NEVER_PAUSED = new Set(['security', 'help']);

const PAUSES: PauseMode[] = ['none', 'actions', 'all'];
const RULES: FamilyRule[] = ['off', 'read', 'ask'];

function unwrap(v: unknown): unknown {
  if (typeof v !== 'string') return v;
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
}

export function parsePause(v: unknown): PauseMode {
  const x = unwrap(v);
  return PAUSES.includes(x as PauseMode) ? (x as PauseMode) : 'none';
}

export function parseFamilyRules(v: unknown): Record<string, FamilyRule> {
  const x = unwrap(v);
  if (!x || typeof x !== 'object' || Array.isArray(x)) return {};
  const out: Record<string, FamilyRule> = {};
  for (const [family, rule] of Object.entries(x as Record<string, unknown>))
    if (RULES.includes(rule as FamilyRule) && /^[a-z0-9_-]+$/i.test(family))
      out[family] = rule as FamilyRule;
  return out;
}

export function governanceFromRows(rows: { key: string; value: unknown }[] | null): Governance {
  const map = new Map((rows ?? []).map((r) => [r.key, r.value]));
  return {
    pause: parsePause(map.get('pause')),
    families: parseFamilyRules(map.get('family_rules')),
  };
}

export interface GovernanceCall {
  family: string;
  blastRadius: BlastRadius;
}

export interface GovernanceVerdict {
  decision: 'block' | 'confirm';
  reason: string;
  /** Qué la decidió, para contarla en la consola. */
  source: 'pause' | 'family';
}

/** Lo que dice el gobierno de una llamada; null = no tiene nada que decir. */
export function governanceDecision(g: Governance, call: GovernanceCall): GovernanceVerdict | null {
  const changes = call.blastRadius !== 'read';
  if (!NEVER_PAUSED.has(call.family)) {
    if (g.pause === 'all')
      return {
        decision: 'block',
        source: 'pause',
        reason:
          'Cortex está en pausa en esta empresa: un administrador detuvo todas sus herramientas. Se puede reanudar en Administración → Gobierno de la IA.',
      };
    if (g.pause === 'actions' && changes)
      return {
        decision: 'block',
        source: 'pause',
        reason:
          'Cortex está en «solo consulta» en esta empresa: un administrador pausó todo lo que cambia, envía o borra. Se puede reanudar en Administración → Gobierno de la IA.',
      };
  }
  const rule = g.families[call.family];
  if (rule === 'off')
    return {
      decision: 'block',
      source: 'family',
      reason: 'Un administrador apagó esta área para Cortex en esta empresa (Gobierno de la IA).',
    };
  if (rule === 'read' && changes)
    return {
      decision: 'block',
      source: 'family',
      reason:
        'En esta área Cortex solo puede consultar: un administrador no le permite hacer cambios (Gobierno de la IA).',
    };
  if (rule === 'ask' && changes)
    return {
      decision: 'confirm',
      source: 'family',
      reason: 'En esta área un administrador pidió que Cortex pregunte antes de cualquier cambio.',
    };
  return null;
}

// ---------------------------------------------------------------------------
// Ensayo: qué habría pasado con estas reglas en lo que Cortex hizo de verdad.
// ---------------------------------------------------------------------------

export interface PastCall {
  toolId: string;
  family: string;
  blastRadius: BlastRadius;
  /** Lo que se decidió entonces (allowed, confirmed, delegated, blocked…). */
  decision: string | null;
}

export interface GovernanceRehearsal {
  seen: number;
  /** Llamadas que se hicieron y ahora quedarían bloqueadas. */
  wouldBlock: number;
  /** Llamadas que se hicieron sin preguntar y ahora pedirían permiso. */
  wouldAsk: number;
  byFamily: Array<{ family: string; block: number; ask: number }>;
  examples: Array<{ toolId: string; verdict: 'block' | 'confirm' }>;
}

export function rehearseGovernance(g: Governance, calls: PastCall[]): GovernanceRehearsal {
  const fam = new Map<string, { block: number; ask: number }>();
  const examples: GovernanceRehearsal['examples'] = [];
  const seenExample = new Set<string>();
  let wouldBlock = 0;
  let wouldAsk = 0;
  for (const c of calls) {
    // Lo que ya se había bloqueado o preguntado no cambia de suerte.
    if (c.decision === 'blocked' || c.decision === 'confirm_required') continue;
    const v = governanceDecision(g, c);
    if (!v) continue;
    const askedAnyway = c.decision === 'confirmed';
    if (v.decision === 'confirm' && askedAnyway) continue;
    const slot = fam.get(c.family) ?? { block: 0, ask: 0 };
    if (v.decision === 'block') {
      wouldBlock++;
      slot.block++;
    } else {
      wouldAsk++;
      slot.ask++;
    }
    fam.set(c.family, slot);
    if (examples.length < 8 && !seenExample.has(c.toolId)) {
      seenExample.add(c.toolId);
      examples.push({ toolId: c.toolId, verdict: v.decision });
    }
  }
  return {
    seen: calls.length,
    wouldBlock,
    wouldAsk,
    byFamily: [...fam.entries()]
      .map(([family, n]) => ({ family, ...n }))
      .sort((a, b) => b.block + b.ask - (a.block + a.ask)),
    examples,
  };
}
