import { enqueueJobsStrict } from '@/lib/jobs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type GmailSweepMailbox,
  buildGmailSweepPage,
  dispatchGmailSweepPage,
  gmailSweepEvents,
  intakeFlag,
} from './gmail-sweep-dispatcher';

function mailbox(n: number, organizationId = `org-${n % 7}`): GmailSweepMailbox {
  return { userId: n.toString().padStart(4, '0'), organizationId };
}

async function drain(rows: GmailSweepMailbox[], pageSize = 200) {
  const dispatched: GmailSweepMailbox[] = [];
  let afterUserId: string | undefined;
  do {
    const page = await buildGmailSweepPage({
      afterUserId,
      pageSize,
      load: async (after, limit) =>
        rows.filter((row) => !after || row.userId > after).slice(0, limit),
    });
    dispatched.push(...page.mailboxes);
    afterUserId = page.nextAfterUserId;
  } while (afterUserId);
  return dispatched;
}

describe('gmail sweep dispatcher', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('covers more than two pages without omissions', async () => {
    const rows = Array.from({ length: 450 }, (_, index) => mailbox(index));
    expect(await drain(rows)).toEqual(rows);
  });

  it('emits nothing for an empty fleet', async () => {
    const page = await buildGmailSweepPage({
      pageSize: 200,
      load: async () => [],
    });
    expect(gmailSweepEvents(page)).toEqual([]);
  });

  it('does not dispatch a mailbox paused between pages', async () => {
    const active = Array.from({ length: 201 }, (_, index) => mailbox(index));
    const first = await buildGmailSweepPage({
      pageSize: 200,
      load: async (_after, limit) => active.slice(0, limit),
    });
    active.splice(200, 1);
    const second = await buildGmailSweepPage({
      afterUserId: first.nextAfterUserId,
      pageSize: 200,
      load: async (after, limit) =>
        active.filter((row) => !after || row.userId > after).slice(0, limit),
    });
    expect(second.mailboxes).toEqual([]);
  });

  it('propagates a page failure without advancing the cursor', async () => {
    const seen: Array<string | undefined> = [];
    const load = async (after: string | undefined) => {
      seen.push(after);
      if (seen.length === 1) throw new Error('database unavailable');
      return [mailbox(201)];
    };
    await expect(buildGmailSweepPage({ afterUserId: '0199', pageSize: 200, load })).rejects.toThrow(
      'database unavailable',
    );
    const retry = await buildGmailSweepPage({ afterUserId: '0199', pageSize: 200, load });
    expect(seen).toEqual(['0199', '0199']);
    expect(retry.mailboxes).toEqual([mailbox(201)]);
  });

  it('keeps organization identity even if an upstream fixture repeats a user id', () => {
    const events = gmailSweepEvents({
      mailboxes: [mailbox(1, 'org-a'), mailbox(1, 'org-b')],
    });
    expect(events.map((event) => event.data)).toEqual([
      { userId: '0001', organizationId: 'org-a' },
      { userId: '0001', organizationId: 'org-b' },
    ]);
  });

  it('does not report success when a strict queue fails after a partial dispatch', async () => {
    const page = {
      mailboxes: [mailbox(1), mailbox(2)],
      nextAfterUserId: '0002',
    };
    vi.stubEnv('JOBS_WORKER_URL', 'https://jobs.example.test');
    vi.stubEnv('JOBS_SECRET', 'test-secret');
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 202 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(enqueueJobsStrict(gmailSweepEvents(page))).rejects.toThrow(
      'No se pudo encolar el trabajo gmail/sweep.user',
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('uses the strict queue capability when the pg-boss shim exposes it', async () => {
    const strict = vi.fn().mockRejectedValue(new Error('queue rejected'));
    await expect(
      dispatchGmailSweepPage(
        {
          run: async (_name, fn) => fn(),
          sendEvent: async () => undefined,
          sendEventStrict: strict,
          sleep: async () => undefined,
        },
        { mailboxes: [mailbox(1)] },
      ),
    ).rejects.toThrow('queue rejected');
    expect(strict).toHaveBeenCalledOnce();
  });

  describe('one sweep per account (several rows per person)', () => {
    const row = (user: string, state: string, account?: string): GmailSweepMailbox => ({
      userId: user,
      organizationId: 'org-1',
      stateId: state,
      ...(account ? { integrationId: account } : {}),
    });

    it('names the account in the event and keeps the old shape when there is none', () => {
      const events = gmailSweepEvents({
        mailboxes: [row('u1', 's1', 'acc-1'), row('u1', 's2', 'acc-2'), row('u2', 's3')],
      });
      expect(events.map((e) => e.data)).toEqual([
        { userId: 'u1', organizationId: 'org-1', integrationId: 'acc-1' },
        { userId: 'u1', organizationId: 'org-1', integrationId: 'acc-2' },
        { userId: 'u2', organizationId: 'org-1' },
      ]);
    });

    it('marks the accounts that are not the primary one so the per-person intake runs once', () => {
      const events = gmailSweepEvents({
        mailboxes: [{ ...row('u1', 's2', 'acc-2'), intake: false }],
      });
      expect(events[0]?.data).toMatchObject({ integrationId: 'acc-2', intake: false });
    });

    it('intakeFlag: only the primary (or an account-less row) handles the person-level intake', () => {
      const primary = new Map([['u1', 'acc-1']]);
      expect(intakeFlag({ userId: 'u1', integrationId: 'acc-1' }, primary)).toBe(true);
      expect(intakeFlag({ userId: 'u1', integrationId: 'acc-2' }, primary)).toBe(false);
      expect(intakeFlag({ userId: 'u1', integrationId: null }, primary)).toBe(true);
      expect(intakeFlag({ userId: 'u9', integrationId: 'acc-9' }, primary)).toBe(true);
    });

    it('pages by (user, row): two accounts of one person are never split or skipped', async () => {
      const rows = [
        row('u1', 's1', 'a'),
        row('u1', 's2', 'b'),
        row('u1', 's3', 'c'),
        row('u2', 's4', 'd'),
        row('u3', 's5', 'e'),
      ];
      const seen: GmailSweepMailbox[] = [];
      let afterUserId: string | undefined;
      let afterStateId: string | undefined;
      do {
        const page = await buildGmailSweepPage({
          afterUserId,
          afterStateId,
          pageSize: 2,
          load: async (user, limit, state) =>
            rows
              .filter(
                (r) =>
                  !user ||
                  (state
                    ? r.userId > user || (r.userId === user && (r.stateId ?? '') > state)
                    : r.userId > user),
              )
              .slice(0, limit),
        });
        seen.push(...page.mailboxes);
        afterUserId = page.nextAfterUserId;
        afterStateId = page.nextAfterStateId;
      } while (afterUserId);
      expect(seen).toEqual(rows);
    });

    it('the continuation event carries the row cursor, and an old cursor still works', () => {
      const events = gmailSweepEvents({
        mailboxes: [row('u1', 's2', 'b')],
        nextAfterUserId: 'u1',
        nextAfterStateId: 's2',
      });
      expect(events.at(-1)).toEqual({
        name: 'gmail/sweep',
        data: { afterUserId: 'u1', afterStateId: 's2' },
      });
      expect(gmailSweepEvents({ mailboxes: [], nextAfterUserId: 'u1' }).at(-1)?.data).toEqual({
        afterUserId: 'u1',
      });
    });
  });
});
