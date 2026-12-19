import { beforeEach, describe, expect, it, vi } from 'vitest';
import { evaluate } from './enforce';
import {
  type Governance,
  governanceDecision,
  governanceFromRows,
  parseFamilyRules,
  rehearseGovernance,
} from './governance';
import { resetPolicyCache } from './store';

const g = (over: Partial<Governance> = {}): Governance => ({
  pause: 'none',
  families: {},
  ...over,
});

describe('governanceDecision', () => {
  it('sin reglas no dice nada', () => {
    expect(governanceDecision(g(), { family: 'gmail', blastRadius: 'external_send' })).toBeNull();
  });

  it('«solo consulta» deja leer y bloquea lo que cambia', () => {
    const p = g({ pause: 'actions' });
    expect(governanceDecision(p, { family: 'gmail', blastRadius: 'read' })).toBeNull();
    expect(
      governanceDecision(p, { family: 'gmail', blastRadius: 'internal_write' })?.decision,
    ).toBe('block');
  });

  it('la pausa total bloquea hasta leer, salvo seguridad (para poder quitarla)', () => {
    const p = g({ pause: 'all' });
    expect(governanceDecision(p, { family: 'trackers', blastRadius: 'read' })?.source).toBe(
      'pause',
    );
    expect(governanceDecision(p, { family: 'security', blastRadius: 'internal_write' })).toBeNull();
  });

  it('por área: apagada, solo consulta y pregunta antes', () => {
    const p = g({ families: { payments: 'off', hubspot: 'read', gmail: 'ask' } });
    expect(governanceDecision(p, { family: 'payments', blastRadius: 'read' })?.decision).toBe(
      'block',
    );
    expect(governanceDecision(p, { family: 'hubspot', blastRadius: 'read' })).toBeNull();
    expect(governanceDecision(p, { family: 'hubspot', blastRadius: 'bulk' })?.decision).toBe(
      'block',
    );
    expect(governanceDecision(p, { family: 'gmail', blastRadius: 'read' })).toBeNull();
    expect(governanceDecision(p, { family: 'gmail', blastRadius: 'external_send' })?.decision).toBe(
      'confirm',
    );
  });

  it('lee lo guardado y descarta lo que no entiende', () => {
    expect(
      governanceFromRows([
        { key: 'pause', value: '"actions"' },
        { key: 'family_rules', value: { gmail: 'ask', x: 'whatever', 'bad key!': 'off' } },
      ]),
    ).toEqual({ pause: 'actions', families: { gmail: 'ask' } });
    expect(parseFamilyRules('nada')).toEqual({});
    expect(governanceFromRows([{ key: 'pause', value: 'raro' }]).pause).toBe('none');
  });
});

describe('rehearseGovernance', () => {
  it('cuenta lo que se habría bloqueado o preguntado, sin contar lo que ya se paró', () => {
    const r = rehearseGovernance(g({ families: { payments: 'off', gmail: 'ask' } }), [
      {
        toolId: 'payments.pay',
        family: 'payments',
        blastRadius: 'internal_write',
        decision: 'allowed',
      },
      {
        toolId: 'payments.pay',
        family: 'payments',
        blastRadius: 'internal_write',
        decision: 'blocked',
      },
      {
        toolId: 'gmail.send_message',
        family: 'gmail',
        blastRadius: 'external_send',
        decision: 'allowed',
      },
      {
        toolId: 'gmail.send_message',
        family: 'gmail',
        blastRadius: 'external_send',
        decision: 'confirmed',
      },
      { toolId: 'gmail.search', family: 'gmail', blastRadius: 'read', decision: 'allowed' },
    ]);
    expect(r).toMatchObject({ seen: 5, wouldBlock: 1, wouldAsk: 1 });
    expect(r.byFamily.map((f) => f.family).sort()).toEqual(['gmail', 'payments']);
    expect(r.examples).toHaveLength(2);
  });
});

describe('evaluate con gobierno', () => {
  beforeEach(() => resetPolicyCache());

  function db(rows: { key: string; value: unknown }[]) {
    return {
      from: vi.fn(() => ({
        select: vi.fn().mockResolvedValue({ data: rows, error: null }),
        insert: vi.fn().mockResolvedValue({ data: null, error: null }),
      })),
    } as never;
  }

  it('la pausa bloquea un cambio y lo explica en palabras simples', async () => {
    const ev = await evaluate({
      tool: { id: 'trackers.update_row' },
      input: {},
      db: db([{ key: 'pause', value: 'actions' }]),
      userId: 'u1',
      organizationId: 'org-pausa',
    });
    expect(ev.decision).toBe('block');
    expect(ev.governance?.source).toBe('pause');
  });

  it('«pregunta antes» exige confirmación aunque la doctrina lo dejaría pasar', async () => {
    const ev = await evaluate({
      tool: { id: 'trackers.update_row' },
      input: {},
      db: db([{ key: 'family_rules', value: { trackers: 'ask' } }]),
      userId: 'u1',
      organizationId: 'org-ask',
    });
    expect(ev.doctrine).toBe('allow');
    expect(ev.decision).toBe('confirm');
    expect(ev.mandate).toBeNull();
  });
});
