import { describe, expect, it } from 'vitest';
import { pickOwnAccount } from '../google/own-account';
import { pickLedgerRow } from './ingest-thread';
import { pickSyncRow } from './sync-state';

type R = { id: string; integration_id: string | null; paused: boolean };
const r = (id: string, integration_id: string | null, paused = false): R => ({
  id,
  integration_id,
  paused,
});

describe('pickSyncRow: which account learns', () => {
  it('backfilled data: the only row belongs to the primary account', () => {
    const rows = [r('s1', 'A')];
    expect(pickSyncRow(rows, 'A')?.id).toBe('s1');
  });

  it('without an account, it is the PRIMARY one, even when another account also learns', () => {
    const rows = [r('s2', 'B'), r('s1', 'A')];
    expect(pickSyncRow(rows, 'A')?.id).toBe('s1');
    expect(pickSyncRow(rows, 'B')?.id).toBe('s2');
  });

  it('making another account primary does not move the learning: the old row stays on its account', () => {
    const rows = [r('s1', 'A')];
    // B pasa a ser la principal y no tiene fila: no aprende, y A sigue aprendiendo si se le pregunta por A.
    expect(pickSyncRow(rows, 'B')).toBeNull();
    expect(pickSyncRow(rows, 'B', 'A')?.id).toBe('s1');
  });

  it('a named account only ever gets its own row, never the primary one', () => {
    const rows = [r('s1', 'A')];
    expect(pickSyncRow(rows, 'A', 'B')).toBeNull();
  });

  it('opt-in: an account with no row does not learn', () => {
    expect(pickSyncRow([], 'A')).toBeNull();
    expect(pickSyncRow([r('s1', 'A')], 'A', 'C')).toBeNull();
  });

  it('a row with no account that is still active (made by the old code) counts as the primary one', () => {
    expect(pickSyncRow([r('legacy', null)], 'A')?.id).toBe('legacy');
    expect(pickSyncRow([r('legacy', null)], null)?.id).toBe('legacy');
  });

  it('a paused row with no account (a disconnected account) is not the primary learning', () => {
    expect(pickSyncRow([r('old', null, true)], 'A')).toBeNull();
  });

  it('the primary row wins over a leftover unattributed one', () => {
    expect(pickSyncRow([r('legacy', null), r('s1', 'A')], 'A')?.id).toBe('s1');
  });
});

describe('pickOwnAccount: learning and writing are only for own accounts', () => {
  const accounts = [
    {
      id: 'A',
      email: 'yo@x.co',
      label: null,
      isPrimary: true,
      shared: false,
      scopes: [],
      mine: true,
    },
    {
      id: 'B',
      email: 'Ventas@x.co',
      label: null,
      isPrimary: false,
      shared: true,
      scopes: [],
      mine: true,
    },
    {
      id: 'C',
      email: 'ana@x.co',
      label: null,
      isPrimary: false,
      shared: true,
      scopes: [],
      mine: false,
    },
  ];

  it('defaults to the own primary', () => {
    expect(pickOwnAccount(accounts)?.id).toBe('A');
  });

  it('finds an own account by email (any case) or id', () => {
    expect(pickOwnAccount(accounts, 'ventas@x.co')?.id).toBe('B');
    expect(pickOwnAccount(accounts, 'B')?.id).toBe('B');
  });

  it('never returns a company-shared account of somebody else', () => {
    expect(pickOwnAccount(accounts, 'ana@x.co')).toBeNull();
    expect(pickOwnAccount(accounts, 'C')).toBeNull();
  });

  it('a person who only sees shared accounts has no own account', () => {
    expect(pickOwnAccount(accounts.filter((a) => !a.mine))).toBeNull();
  });
});

describe('pickLedgerRow: the thread ledger is per account', () => {
  const rows = [
    { id: 'l1', integration_id: 'A' },
    { id: 'l2', integration_id: 'B' },
  ];
  it('the same threadId in another mailbox is another row', () => {
    expect(pickLedgerRow(rows, 'B')?.id).toBe('l2');
    expect(pickLedgerRow(rows, 'C')).toBeNull();
  });
  it('a caller that does not know the account still finds the person-level row', () => {
    expect(pickLedgerRow([{ id: 'old', integration_id: null }], undefined)?.id).toBe('old');
    // Una fila sin cuenta (la dejó el código viejo) se toma como de la cuenta que pregunta,
    // pero nunca le gana a una fila que ya tiene otra cuenta.
    expect(pickLedgerRow([{ id: 'old', integration_id: null }], 'A')?.id).toBe('old');
    expect(
      pickLedgerRow(
        [
          { id: 'old', integration_id: null },
          { id: 'l2', integration_id: 'B' },
        ],
        'A',
      ),
    ).toBeNull();
  });
});
