import type { Logger, UUID } from '@cortex/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import {
  type IntegrationAccountRow,
  createIntegrationsClient,
  pickDefaultAccount,
  pickRequestedAccount,
  resolveAccountForUse,
  withGoogleAccount,
} from './integrations';
import type { ToolContext } from './types';

const ME = 'user-me';
const OTHER = 'user-other';
const ORG = 'org-1';

function row(over: Partial<IntegrationAccountRow>): IntegrationAccountRow {
  return {
    id: 'row',
    user_id: ME,
    organization_id: ORG,
    account_email: null,
    label: null,
    is_primary: false,
    shared: false,
    scopes: [],
    created_at: '2026-01-01T00:00:00Z',
    ...over,
  };
}

const rows = [
  row({ id: 'a', account_email: 'Ana@Empresa.co', created_at: '2026-01-02T00:00:00Z' }),
  row({
    id: 'b',
    account_email: 'ventas@empresa.co',
    is_primary: true,
    created_at: '2026-01-03T00:00:00Z',
  }),
  row({ id: 'c', user_id: OTHER, account_email: 'privada@otra.co' }),
  row({ id: 'd', user_id: OTHER, account_email: 'compartida@empresa.co', shared: true }),
  row({
    id: 'e',
    user_id: OTHER,
    organization_id: 'org-2',
    account_email: 'ajena@x.co',
    shared: true,
  }),
];

describe('pickDefaultAccount', () => {
  it('uses the primary one even when it is not the oldest', () => {
    expect(pickDefaultAccount(rows, ME)?.id).toBe('b');
  });

  it('falls back to the oldest own row when none is marked', () => {
    const none = rows.map((r) => ({ ...r, is_primary: false }));
    expect(pickDefaultAccount(none, ME)?.id).toBe('a');
  });

  it("never returns somebody else's row, shared or not", () => {
    expect(pickDefaultAccount(rows, 'nobody')).toBeNull();
  });
});

describe('pickRequestedAccount', () => {
  it('finds an own account by email, ignoring case', () => {
    expect(pickRequestedAccount(rows, ME, ORG, 'ana@empresa.co')?.id).toBe('a');
  });

  it('finds an own account by id', () => {
    expect(pickRequestedAccount(rows, ME, ORG, 'b')?.id).toBe('b');
  });

  it('allows a company-shared account of another person in the same organization', () => {
    expect(pickRequestedAccount(rows, ME, ORG, 'compartida@empresa.co')?.id).toBe('d');
  });

  it("refuses another person's private account, even by id", () => {
    expect(pickRequestedAccount(rows, ME, ORG, 'privada@otra.co')).toBeNull();
    expect(pickRequestedAccount(rows, ME, ORG, 'c')).toBeNull();
  });

  it('never crosses organizations', () => {
    expect(pickRequestedAccount(rows, ME, ORG, 'ajena@x.co')).toBeNull();
  });

  it('prefers the own row when the same email is also shared by someone else', () => {
    const dup = [
      row({ id: 'x', user_id: OTHER, account_email: 'ana@empresa.co', shared: true }),
      row({ id: 'y', account_email: 'ana@empresa.co' }),
    ];
    expect(pickRequestedAccount(dup, ME, ORG, 'ANA@empresa.co')?.id).toBe('y');
  });
});

/** Un cliente de mentira: devuelve las filas tal cual y apunta qué filtros se le pidieron. */
function fakeDb(data: IntegrationAccountRow[]) {
  const calls: string[] = [];
  const builder: Record<string, unknown> = {};
  const chain =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push(`${name}(${args.map(String).join(',')})`);
      return builder;
    };
  for (const m of ['select', 'eq', 'or', 'update']) builder[m] = chain(m);
  builder.order = (...args: unknown[]) => {
    calls.push(`order(${args.map((a) => JSON.stringify(a)).join(',')})`);
    return Promise.resolve({ data, error: null });
  };
  const db = { from: () => builder } as unknown as SupabaseClient;
  return { db, calls };
}

const logger = { info() {}, warn() {}, error() {}, debug() {} } as unknown as Logger;

describe('createIntegrationsClient', () => {
  it('hasScopes reads the primary account unless one is requested', async () => {
    const data = [
      row({ id: 'a', scopes: ['gmail.readonly'], created_at: '2026-01-02T00:00:00Z' }),
      row({
        id: 'b',
        is_primary: true,
        scopes: ['drive.readonly'],
        created_at: '2026-01-03T00:00:00Z',
        account_email: 'p@e.co',
      }),
    ];
    const { db } = fakeDb(data);
    const client = createIntegrationsClient(db, ME as UUID, logger);
    expect(await client.hasScopes('google', ['drive.readonly'])).toBe(true);
    expect(await client.hasScopes('google', ['gmail.readonly'])).toBe(false);
    expect(await client.hasScopes('google', ['drive.readonly'], { account: 'a' })).toBe(false);
  });

  it("getAccessToken refuses an account that is another person's private one", async () => {
    const { db } = fakeDb([row({ id: 'c', user_id: OTHER, account_email: 'privada@otra.co' })]);
    const client = createIntegrationsClient(db, ME as UUID, logger);
    await expect(client.getAccessToken('google', { account: 'privada@otra.co' })).rejects.toThrow(
      /available to this user/,
    );
  });

  it('listAccounts marks own and shared accounts and exposes no token', async () => {
    const { db } = fakeDb([
      row({ id: 'b', is_primary: true, account_email: 'p@e.co', shared: true }),
      row({ id: 'd', user_id: OTHER, account_email: 'c@e.co', shared: true }),
    ]);
    const list =
      (await createIntegrationsClient(db, ME as UUID, logger).listAccounts?.('google')) ?? [];
    expect(list.map((a) => [a.email, a.mine, a.isPrimary, a.shared])).toEqual([
      ['p@e.co', true, true, true],
      ['c@e.co', false, false, true],
    ]);
    expect(JSON.stringify(list)).not.toMatch(/token/i);
  });
});

describe('withGoogleAccount', () => {
  it('routes every google call to the requested account', async () => {
    const seen: unknown[] = [];
    const ctx = {
      integrations: {
        getAccessToken: async (_p: string, opts?: unknown) => {
          seen.push(opts);
          return { token: 't', scopes: [] };
        },
        hasScopes: async () => true,
      },
    } as unknown as ToolContext;
    await withGoogleAccount(ctx, 'b@e.co').integrations.getAccessToken('google');
    await withGoogleAccount(ctx, undefined).integrations.getAccessToken('google');
    expect(seen).toEqual([{ account: 'b@e.co' }, undefined]);
  });
});

describe('resolveAccountForUse', () => {
  it('reads: own or company-shared, by email', () => {
    expect(resolveAccountForUse(rows, ME, ORG, 'compartida@empresa.co', 'read')).toMatchObject({
      row: { id: 'd' },
      reason: null,
    });
    expect(resolveAccountForUse(rows, ME, ORG, 'ana@empresa.co', 'read').row?.id).toBe('a');
  });

  it('writes: an own account is fine, by id or by email', () => {
    expect(resolveAccountForUse(rows, ME, ORG, 'ana@empresa.co', 'write').row?.id).toBe('a');
    expect(resolveAccountForUse(rows, ME, ORG, 'b', 'write').row?.id).toBe('b');
  });

  it('writes: a company-shared account of another person is refused, saying why', () => {
    expect(resolveAccountForUse(rows, ME, ORG, 'compartida@empresa.co', 'write')).toEqual({
      row: null,
      reason: 'shared_read_only',
    });
    expect(resolveAccountForUse(rows, ME, ORG, 'd', 'write').reason).toBe('shared_read_only');
  });

  it('writes: a private account of another person or another company is simply not found', () => {
    expect(resolveAccountForUse(rows, ME, ORG, 'privada@otra.co', 'write').reason).toBe(
      'not_found',
    );
    expect(resolveAccountForUse(rows, ME, ORG, 'ajena@x.co', 'write').reason).toBe('not_found');
  });

  it('writes: when the same email is own and shared, the own one is used', () => {
    const dup = [
      row({ id: 'x', user_id: OTHER, account_email: 'ana@empresa.co', shared: true }),
      row({ id: 'y', account_email: 'ana@empresa.co' }),
    ];
    expect(resolveAccountForUse(dup, ME, ORG, 'ana@empresa.co', 'write').row?.id).toBe('y');
  });

  it('without an account, defaults to the own primary and never to a shared one', () => {
    expect(resolveAccountForUse(rows, ME, ORG, undefined, 'write').row?.id).toBe('b');
    const onlyShared = [rows[3] as IntegrationAccountRow];
    expect(resolveAccountForUse(onlyShared, ME, ORG, undefined, 'read').reason).toBe('not_found');
  });
});

/** Un cliente con la empresa fijada, para que las compartidas se vean. */
function pinnedDb(data: IntegrationAccountRow[]) {
  const { db, calls } = fakeDb(data);
  (db as unknown as Record<symbol, unknown>)[Symbol.for('cortex.tenancy.organizationId')] = ORG;
  return { db, calls };
}

describe('writes only with own accounts (enforced in the integrations layer)', () => {
  const data = [
    row({
      id: 'b',
      is_primary: true,
      account_email: 'mia@e.co',
      scopes: ['gmail.compose'],
      created_at: '2026-01-03T00:00:00Z',
    }),
    row({
      id: 'd',
      user_id: OTHER,
      account_email: 'compartida@e.co',
      shared: true,
      scopes: ['gmail.compose'],
    }),
  ];

  it('hasScopes is false for a shared account when the call writes, true when it reads', async () => {
    const client = createIntegrationsClient(pinnedDb(data).db, ME as UUID, logger);
    expect(await client.hasScopes('google', ['gmail.compose'], { account: 'd' })).toBe(true);
    expect(await client.hasScopes('google', ['gmail.compose'], { account: 'd', write: true })).toBe(
      false,
    );
    expect(await client.hasScopes('google', ['gmail.compose'], { account: 'b', write: true })).toBe(
      true,
    );
  });

  it('getAccessToken refuses to write with a shared account and says it is read-only', async () => {
    const client = createIntegrationsClient(pinnedDb(data).db, ME as UUID, logger);
    await expect(
      client.getAccessToken('google', { account: 'compartida@e.co', write: true }),
    ).rejects.toThrow(/sólo puede leer/);
  });

  it('withGoogleAccount keeps the write flag on every google call, even if a caller drops it', async () => {
    const seen: unknown[] = [];
    const ctx = {
      integrations: {
        getAccessToken: async (_p: string, opts?: unknown) => {
          seen.push(opts);
          return { token: 't', scopes: [] };
        },
        hasScopes: async (_p: string, _s: string[], opts?: unknown) => {
          seen.push(opts);
          return true;
        },
      },
    } as unknown as ToolContext;
    const wrapped = withGoogleAccount(ctx, 'b@e.co', { write: true });
    await wrapped.integrations.getAccessToken('google');
    await wrapped.integrations.getAccessToken('google', { write: false });
    await wrapped.integrations.hasScopes('google', ['x']);
    expect(seen).toEqual([
      { account: 'b@e.co', write: true },
      { account: 'b@e.co', write: true },
      { account: 'b@e.co', write: true },
    ]);
  });

  it('lists a shared account for someone who has no Google account of their own', async () => {
    const client = createIntegrationsClient(
      pinnedDb([data[1] as IntegrationAccountRow]).db,
      ME as UUID,
      logger,
    );
    const list = (await client.listAccounts?.('google')) ?? [];
    expect(list.map((a) => [a.email, a.mine, a.shared])).toEqual([
      ['compartida@e.co', false, true],
    ]);
  });
});
