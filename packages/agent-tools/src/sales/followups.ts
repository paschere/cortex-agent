import { bogotaToday, daysBetween } from '../commitments/shape';
import type { SalesDocumentRow } from './shape';

/**
 * SEGUIMIENTO DE COTIZACIONES. Función pura: dado lo que hay en ventas, dice a
 * cuáles cotizaciones enviadas conviene escribirles hoy.
 *
 *   - «sin respuesta»: se envió hace `quietDays` días o más y nadie contestó.
 *   - «por vencer»: sigue vigente pero su `valid_until` cae en `expiringDays`
 *     días o menos (hoy incluido).
 *   - «venció sin respuesta»: ya pasó su fecha sin que dijeran que sí ni que no
 *     (se muestra sólo `expiredGraceDays` días después: más viejo es historia).
 *
 * Una cotización que ya se aceptó, rechazó, anuló o se volvió pedido nunca
 * aparece. Un documento que no es cotización tampoco. El autopiloto la puede
 * conectar después; aquí no se manda nada.
 */

export const DEFAULT_QUIET_DAYS = 5;
export const DEFAULT_EXPIRING_DAYS = 3;
const DEFAULT_EXPIRED_GRACE_DAYS = 15;

export type QuoteFollowupReason = 'quiet' | 'expiring' | 'expired';

export interface QuoteFollowupInput {
  quotes: ReadonlyArray<
    Pick<
      SalesDocumentRow,
      | 'id'
      | 'kind'
      | 'status'
      | 'number'
      | 'client_name'
      | 'client_email'
      | 'total'
      | 'currency'
      | 'sent_at'
      | 'valid_until'
      | 'share_views'
    >
  >;
  /** `YYYY-MM-DD` en Bogotá; por defecto hoy. */
  today?: string;
  quietDays?: number;
  expiringDays?: number;
  expiredGraceDays?: number;
}

export interface QuoteFollowup {
  id: string;
  number: number;
  clientName: string;
  clientEmail: string | null;
  total: number;
  currency: string;
  reason: QuoteFollowupReason;
  /** Días desde que se envió (null si no se sabe cuándo). */
  daysSinceSent: number | null;
  /** Días que faltan para vencer; negativo = ya venció. Null sin fecha. */
  daysToExpire: number | null;
  /** ¿Abrió el enlace al menos una vez? Cambia el tono del mensaje. */
  opened: boolean;
  /** La frase para la lista. */
  sentence: string;
}

/** La fecha de Bogotá de un instante ISO. */
function bogotaDay(iso: string): string {
  return bogotaToday(new Date(iso));
}

const URGENCY: Record<QuoteFollowupReason, number> = { expiring: 0, quiet: 1, expired: 2 };

export function quoteFollowups(input: QuoteFollowupInput): QuoteFollowup[] {
  const today = input.today ?? bogotaToday();
  const quietDays = input.quietDays ?? DEFAULT_QUIET_DAYS;
  const expiringDays = input.expiringDays ?? DEFAULT_EXPIRING_DAYS;
  const grace = input.expiredGraceDays ?? DEFAULT_EXPIRED_GRACE_DAYS;
  const out: QuoteFollowup[] = [];

  for (const q of input.quotes) {
    if (q.kind !== 'quote' || q.status !== 'enviada') continue;
    const sentDay = q.sent_at ? bogotaDay(q.sent_at) : null;
    const daysSinceSent = sentDay ? Math.max(0, daysBetween(sentDay, today)) : null;
    const daysToExpire = q.valid_until ? daysBetween(today, q.valid_until) : null;

    let reason: QuoteFollowupReason | null = null;
    if (daysToExpire !== null && daysToExpire < 0) {
      if (-daysToExpire <= grace) reason = 'expired';
    } else if (daysToExpire !== null && daysToExpire <= expiringDays) {
      reason = 'expiring';
    } else if (daysSinceSent !== null && daysSinceSent >= quietDays) {
      reason = 'quiet';
    }
    if (!reason) continue;

    const opened = (q.share_views ?? 0) > 0;
    const sentence =
      reason === 'expired'
        ? `Venció hace ${-(daysToExpire as number)} día${(daysToExpire as number) === -1 ? '' : 's'} y no respondieron.`
        : reason === 'expiring'
          ? daysToExpire === 0
            ? 'Vence hoy y no han respondido.'
            : `Vence en ${daysToExpire} día${daysToExpire === 1 ? '' : 's'} y no han respondido.`
          : `Enviada hace ${daysSinceSent} días sin respuesta${opened ? ' (abrió el enlace)' : ' (no ha abierto el enlace)'}.`;

    out.push({
      id: q.id,
      number: q.number,
      clientName: q.client_name,
      clientEmail: q.client_email,
      total: q.total,
      currency: q.currency,
      reason,
      daysSinceSent,
      daysToExpire,
      opened,
      sentence,
    });
  }

  // Lo más urgente primero; a igual urgencia, la de más plata.
  return out.sort(
    (a, b) =>
      URGENCY[a.reason] - URGENCY[b.reason] ||
      (a.daysToExpire ?? 9999) - (b.daysToExpire ?? 9999) ||
      b.total - a.total,
  );
}
