import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolContext } from '../../index';
const transport = vi.hoisted(() => ({ read: vi.fn(), act: vi.fn(), control: vi.fn() }));
vi.mock('../client', () => ({ createHttpTransport: () => transport }));
import { browserAct, browserReadPage } from '../live';
import { STALL_ASK } from '../live-guard';
import { emptySnapshot } from './fixtures';

const ctx = { organizationId: 'org-a', userId: 'person-a', logger: {} } as ToolContext;
const RECAPTCHA = 'https://www.google.com/recaptcha/api2/anchor';
const button = {
  ref: 'e1',
  role: 'button',
  name: 'Consultar',
  tag: 'button',
  type: null,
  disabled: false,
  value: null,
  targets: [{ kind: 'role' as const, value: 'button', name: 'Consultar' }],
};
const robot = {
  ...button,
  ref: 'e2',
  role: 'checkbox',
  name: 'No soy un robot',
  targets: [
    {
      kind: 'role' as const,
      value: 'checkbox',
      name: 'No soy un robot',
      framePath: [{ url: RECAPTCHA, name: '' }],
    },
  ],
};

let n = 0;
const sid = () => `s-${++n}`;

beforeEach(() => {
  vi.clearAllMocks();
  transport.control.mockResolvedValue({ ok: true, data: {} });
});

describe('la pestaña viva frena sola', () => {
  it('se niega a hacerle clic a un captcha y le pide ayuda a la persona', async () => {
    const page = emptySnapshot({ url: 'https://portal.gov.co/a', elements: [button, robot] });
    transport.read.mockResolvedValue({ ok: true, data: page });
    const sessionId = sid();
    const out = await browserAct.handler(
      { sessionId, action: 'click', ref: 'e2', name: 'No soy un robot' },
      ctx,
    );
    expect(out.ok).toBe(false);
    expect(out.waitingForPerson).toMatch(/no soy un robot/i);
    expect(transport.act).not.toHaveBeenCalled();
    expect(transport.control).toHaveBeenCalledWith(
      sessionId,
      'request',
      expect.stringMatching(/Resuélvela tú/),
      expect.any(String),
    );
    expect(browserAct.outputSchema.safeParse(out).success).toBe(true);
  });

  it('si un paso lleva a un captcha, levanta la mano una sola vez por página', async () => {
    const sessionId = sid();
    const before = emptySnapshot({ url: 'https://portal.gov.co/b', elements: [button] });
    const after = emptySnapshot({ url: 'https://portal.gov.co/c', elements: [button, robot] });
    transport.read.mockResolvedValue({ ok: true, data: before });
    transport.act.mockResolvedValue({
      ok: true,
      data: { ok: true, matchedTarget: null, snapshot: after },
    });
    const out = await browserAct.handler(
      { sessionId, action: 'click', ref: 'e1', name: 'Consultar' },
      ctx,
    );
    expect(out.waitingForPerson).toBeTruthy();
    expect(out.message).toMatch(/Termina tu turno/);
    expect(transport.control).toHaveBeenCalledTimes(1);

    // La persona lo resolvió y devolvió el control: la casilla sigue ahí, marcada.
    transport.read.mockResolvedValue({ ok: true, data: after });
    const read = await browserReadPage.handler({ sessionId }, ctx);
    expect(read.waitingForPerson).toBeUndefined();
    expect(transport.control).toHaveBeenCalledTimes(1);
  });

  it('cuenta los clics que no mueven la página y al final pide ayuda', async () => {
    const sessionId = sid();
    const page = emptySnapshot({ url: 'https://portal.gov.co/d', elements: [button] });
    transport.read.mockResolvedValue({ ok: true, data: page });
    transport.act.mockResolvedValue({
      ok: true,
      data: { ok: true, matchedTarget: null, snapshot: page },
    });
    const outs = [];
    for (let i = 0; i < STALL_ASK; i += 1) {
      outs.push(
        await browserAct.handler({ sessionId, action: 'click', ref: 'e1', name: 'Consultar' }, ctx),
      );
    }
    expect(outs[0]?.stalled).toBe(1);
    expect(outs[2]?.message).toMatch(/No repitas/);
    const last = outs.at(-1);
    expect(last?.waitingForPerson).toMatch(/No logro avanzar/);
    expect(transport.control).toHaveBeenCalledWith(
      sessionId,
      'request',
      expect.stringMatching(/No logro avanzar/),
      expect.any(String),
    );
    for (const o of outs) expect(browserAct.outputSchema.safeParse(o).success).toBe(true);
  });
});
