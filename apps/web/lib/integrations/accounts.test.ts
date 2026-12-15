import { describe, expect, it } from 'vitest';
import { type ExistingAccountRow, planGoogleAccountSave } from './accounts';

const row = (over: Partial<ExistingAccountRow>): ExistingAccountRow => ({
  id: 'r1',
  account_email: 'ana@empresa.co',
  scopes: ['gmail.readonly'],
  refresh_token_enc: 'old-refresh',
  is_primary: true,
  created_at: '2026-01-01T00:00:00Z',
  ...over,
});

describe('planGoogleAccountSave', () => {
  it('makes the first account of a person the primary one', () => {
    const plan = planGoogleAccountSave({
      rows: [],
      email: 'ana@empresa.co',
      scopes: ['drive.readonly'],
      refreshEnc: 'new',
    });
    expect(plan).toMatchObject({
      action: 'insert',
      isPrimary: true,
      accountEmail: 'ana@empresa.co',
    });
  });

  it('updates the row of the same email (any case) and merges its scopes', () => {
    const plan = planGoogleAccountSave({
      rows: [row({})],
      email: 'Ana@Empresa.co',
      scopes: ['drive.readonly'],
      refreshEnc: null,
    });
    expect(plan).toMatchObject({
      action: 'update',
      id: 'r1',
      refreshEnc: 'old-refresh',
      isPrimary: true,
    });
    expect((plan as { scopes: string[] }).scopes.sort()).toEqual([
      'drive.readonly',
      'gmail.readonly',
    ]);
  });

  it('a new email inserts a second, non-primary row and does not touch the first', () => {
    const plan = planGoogleAccountSave({
      rows: [row({})],
      email: 'ventas@empresa.co',
      scopes: ['drive.readonly'],
      refreshEnc: 'new',
    });
    expect(plan).toEqual({
      action: 'insert',
      scopes: ['drive.readonly'],
      refreshEnc: 'new',
      accountEmail: 'ventas@empresa.co',
      isPrimary: false,
    });
  });

  it('never carries the old refresh token over to a different account', () => {
    const plan = planGoogleAccountSave({
      rows: [row({})],
      email: 'otra@x.co',
      scopes: [],
      refreshEnc: null,
    });
    expect(plan).toMatchObject({ action: 'insert', refreshEnc: null });
  });

  it('falls back to the primary row when the email cannot be read', () => {
    const plan = planGoogleAccountSave({
      rows: [
        row({ id: 'old', is_primary: false, account_email: 'a@x.co' }),
        row({ id: 'main', account_email: 'b@x.co', created_at: '2026-02-01T00:00:00Z' }),
      ],
      email: null,
      scopes: ['x'],
      refreshEnc: 'new',
    });
    expect(plan).toMatchObject({ action: 'update', id: 'main', accountEmail: null });
  });

  it('with no email and no rows still creates a primary row', () => {
    const plan = planGoogleAccountSave({ rows: [], email: null, scopes: ['x'], refreshEnc: 'n' });
    expect(plan).toMatchObject({ action: 'insert', isPrimary: true, accountEmail: null });
  });
});
