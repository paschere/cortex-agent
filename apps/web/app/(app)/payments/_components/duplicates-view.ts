import type { DuplicateReview } from '@cortex/agent-tools';
import { money, shortDate } from './format';

/**
 * Lo que la cola de posibles duplicados (0249) le entrega al navegador: cada
 * lado ya escrito, y qué pasa hoy con el par. El componente no calcula nada.
 */

export interface DuplicateSideView {
  origin: string;
  number: string | null;
  party: string | null;
  taxId: string | null;
  amount: string | null;
  date: string;
}

export interface DuplicateView {
  id: string;
  domain: 'invoice' | 'movement';
  /** «Factura» o «Movimiento». */
  what: string;
  reason: string;
  /** true: hoy cuentan una sola vez. false: hoy cuentan las dos. */
  autoMerged: boolean;
  /** Los valores de los dos lados no coinciden. */
  amountsDiffer: boolean;
  left: DuplicateSideView;
  right: DuplicateSideView;
}

function side(s: DuplicateReview['left']): DuplicateSideView {
  return {
    origin: s.origin,
    number: s.number,
    party: s.party,
    taxId: s.taxId,
    amount: s.total == null ? null : money(s.total, s.currency ?? 'COP'),
    date: shortDate(s.date),
  };
}

export function duplicateView(r: DuplicateReview): DuplicateView {
  return {
    id: r.id,
    domain: r.domain,
    what: r.domain === 'invoice' ? 'Factura' : 'Movimiento',
    reason: r.reasonText,
    autoMerged: r.autoMerged,
    amountsDiffer:
      r.left.total != null && r.right.total != null && Math.abs(r.left.total - r.right.total) > 0.5,
    left: side(r.left),
    right: side(r.right),
  };
}
