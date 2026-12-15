import { describe, expect, it } from 'vitest';
import { quoteFollowups } from './followups';

const base = {
  kind: 'quote' as const,
  status: 'enviada' as const,
  client_email: 'a@b.co',
  currency: 'COP',
  share_views: 0,
};
const q = (over: Record<string, unknown>) =>
  ({ id: 'x', number: 1, client_name: 'Nexa', total: 1000, sent_at: null, valid_until: null, ...base, ...over }) as never;

const TODAY = '2026-12-15';

describe('quoteFollowups', () => {
  it('flags a quote sent 6 days ago with no answer', () => {
    const r = quoteFollowups({
      quotes: [q({ id: 'a', sent_at: '2026-12-09T15:00:00Z' })],
      today: TODAY,
    });
    expect(r).toHaveLength(1);
    expect(r[0]?.reason).toBe('quiet');
    expect(r[0]?.daysSinceSent).toBe(6);
  });

  it('ignores a recent quote', () => {
    expect(
      quoteFollowups({ quotes: [q({ sent_at: '2026-12-14T15:00:00Z' })], today: TODAY }),
    ).toEqual([]);
  });

  it('flags a quote about to expire even if sent yesterday', () => {
    const r = quoteFollowups({
      quotes: [q({ sent_at: '2026-12-14T15:00:00Z', valid_until: '2026-12-17' })],
      today: TODAY,
    });
    expect(r[0]?.reason).toBe('expiring');
    expect(r[0]?.daysToExpire).toBe(2);
  });

  it('flags one that expired recently, drops one expired long ago', () => {
    const r = quoteFollowups({
      quotes: [
        q({ id: 'recent', valid_until: '2026-12-10' }),
        q({ id: 'old', valid_until: '2026-10-01' }),
      ],
      today: TODAY,
    });
    expect(r.map((x) => x.id)).toEqual(['recent']);
    expect(r[0]?.reason).toBe('expired');
  });

  it('never flags accepted, rejected, orders or invoices', () => {
    const r = quoteFollowups({
      quotes: [
        q({ status: 'aceptada', sent_at: '2026-11-01T00:00:00Z' }),
        q({ status: 'rechazada', sent_at: '2026-11-01T00:00:00Z' }),
        q({ kind: 'order', sent_at: '2026-11-01T00:00:00Z' }),
        q({ status: 'borrador', sent_at: null }),
      ],
      today: TODAY,
    });
    expect(r).toEqual([]);
  });

  it('orders expiring first, then quiet by amount, and respects custom thresholds', () => {
    const r = quoteFollowups({
      quotes: [
        q({ id: 'quiet-small', total: 10, sent_at: '2026-12-05T15:00:00Z' }),
        q({ id: 'quiet-big', total: 999, sent_at: '2026-12-05T15:00:00Z' }),
        q({ id: 'exp', sent_at: '2026-12-14T15:00:00Z', valid_until: '2026-12-15' }),
      ],
      today: TODAY,
    });
    expect(r.map((x) => x.id)).toEqual(['exp', 'quiet-big', 'quiet-small']);
    expect(r[0]?.sentence).toBe('Vence hoy y no han respondido.');
    const strict = quoteFollowups({
      quotes: [q({ sent_at: '2026-12-13T15:00:00Z' })],
      today: TODAY,
      quietDays: 2,
    });
    expect(strict).toHaveLength(1);
  });
});
