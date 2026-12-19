import type { UUID } from '@cortex/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { writeAuditEvent } from '../audit';

/**
 * LA VISITA, COMO UNA LÍNEA DE /actividad.
 *
 * Cada gesto de la pestaña viva ya queda auditado uno a uno, y por eso mismo
 * /actividad decía «Di un paso en la página» catorce veces sin decir dónde.
 * Al cerrar la pestaña el servicio devuelve su diario (services/browser/src/
 * journal.ts) y aquí se guarda UNA fila `browser.visit` con lo que una
 * persona quiere saber: en qué sitios estuvo, cuántos pasos, si entró con una
 * llave guardada, si te pidió ayuda y cuánto duró. Sin valores, nunca.
 */
export interface Visit {
  hosts: string[];
  botSteps: number;
  botFailures: number;
  humanTook: number;
  helpAsked: string[];
  secretsTyped: number;
  savedLogins: string[];
  minutes: number;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0);
const strs = (v: unknown, max: number) =>
  Array.isArray(v)
    ? v
        .filter((x): x is string => typeof x === 'string')
        .map((s) => s.slice(0, 160))
        .slice(0, max)
    : [];

/** Lee lo que mandó el servicio sin fiarse de su forma. null si no es una visita. */
export function parseVisit(raw: unknown): Visit | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const hosts = strs(r.hosts, 8);
  if (hosts.length === 0) return null;
  return {
    hosts,
    botSteps: num(r.botSteps),
    botFailures: num(r.botFailures),
    humanTook: num(r.humanTook),
    helpAsked: strs(r.helpAsked, 3),
    secretsTyped: num(r.secretsTyped),
    savedLogins: strs(r.savedLogins, 4),
    minutes: num(r.minutes),
  };
}

export async function recordVisit(opts: {
  db: SupabaseClient;
  userId: UUID;
  agentId?: UUID;
  conversationId?: UUID | null;
  sessionId: string;
  /** Quién la cerró: Cortex al terminar, o la persona con «Detener». */
  closedBy: 'cortex' | 'person';
  visit: Visit;
}): Promise<void> {
  await writeAuditEvent({
    db: opts.db,
    userId: opts.userId,
    ...(opts.agentId ? { agentId: opts.agentId } : {}),
    ...(opts.conversationId ? { conversationId: opts.conversationId } : {}),
    toolId: 'browser.visit',
    input: { sessionId: opts.sessionId },
    status: 'ok',
    latencyMs: 0,
    metadata: { detail: { input: { closedBy: opts.closedBy }, result: opts.visit } },
  });
}
