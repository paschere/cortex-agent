import { MEET_READONLY_SCOPE } from '@cortex/agent-tools';
import { describe, expect, it } from 'vitest';
import { meetingImportTargets } from './meeting-import';

const row = (over: Record<string, unknown>) => ({
  id: 'a',
  user_id: 'u1',
  organization_id: 'o1',
  scopes: [MEET_READONLY_SCOPE],
  meet_import: true,
  ...over,
});

describe('meetingImportTargets: which accounts import meetings', () => {
  it('imports from every account that opted in, one sweep per account', () => {
    const targets = meetingImportTargets([
      row({ id: 'a' }),
      row({ id: 'b' }),
      row({ id: 'c', user_id: 'u2' }),
    ]);
    expect(targets.map((t) => [t.userId, t.integrationId])).toEqual([
      ['u1', 'a'],
      ['u1', 'b'],
      ['u2', 'c'],
    ]);
  });

  it('a second account does not import until it is switched on', () => {
    const targets = meetingImportTargets([row({ id: 'a' }), row({ id: 'b', meet_import: false })]);
    expect(targets.map((t) => t.integrationId)).toEqual(['a']);
    expect(meetingImportTargets([row({ id: 'a', meet_import: null })])).toEqual([]);
  });

  it('needs the Meet permission on that very account', () => {
    expect(
      meetingImportTargets([row({ scopes: ['gmail.readonly'] }), row({ scopes: null })]),
    ).toEqual([]);
  });

  it('does not repeat an account', () => {
    expect(meetingImportTargets([row({}), row({})])).toHaveLength(1);
  });
});
