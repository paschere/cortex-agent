import {
  ConfirmationRequiredError,
  RateLimitError,
  UnauthorizedError,
  ValidationError,
} from '@cortex/core';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { runTool } from './index';
import type { ToolContext, ToolDef } from './types';

function makeCtx(overrides: Partial<ToolContext> = {}): ToolContext {
  // Stub Supabase chain: from().insert/upsert/update/select all return resolved promises.
  const insertResult = { data: null, error: null };
  const upsertResult = { data: null, error: null };
  const noRow = { data: null, error: null };

  const fromBuilder = {
    insert: vi.fn().mockResolvedValue(insertResult),
    upsert: vi.fn().mockResolvedValue(upsertResult),
    update: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ data: null, error: null }) }),
    select: vi.fn().mockReturnValue({
      eq: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue(noRow),
        }),
        maybeSingle: vi.fn().mockResolvedValue(noRow),
      }),
    }),
  };

  const db = {
    from: vi.fn().mockReturnValue(fromBuilder),
  };

  const integrations = {
    getAccessToken: vi.fn(),
    hasScopes: vi.fn().mockResolvedValue(true),
  };

  const logger = {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
    trace: vi.fn(),
    fatal: vi.fn(),
  };

  return {
    organizationId: 'org-test',
    userId: '00000000-0000-0000-0000-000000000001',
    agentId: '00000000-0000-0000-0000-000000000002',
    conversationId: '00000000-0000-0000-0000-000000000003',
    db: db as unknown as ToolContext['db'],
    integrations: integrations as unknown as ToolContext['integrations'],
    logger: logger as unknown as ToolContext['logger'],
    ...overrides,
  };
}

const echoTool: ToolDef<{ msg: string }, { echo: string }> = {
  id: 'test.echo',
  description: 'echo',
  inputSchema: z.object({ msg: z.string() }),
  outputSchema: z.object({ echo: z.string() }),
  handler: async (input) => ({ echo: input.msg }),
};

describe('runTool', () => {
  it('happy path: validates, calls handler, validates output', async () => {
    const ctx = makeCtx();
    const result = await runTool(echoTool, { msg: 'hi' }, ctx);
    expect(result).toEqual({ echo: 'hi' });
  });

  it('throws ValidationError when input is invalid', async () => {
    const ctx = makeCtx();
    await expect(runTool(echoTool, { msg: 123 }, ctx)).rejects.toBeInstanceOf(ValidationError);
  });

  it('throws ConfirmationRequiredError for unconfirmed destructive tool', async () => {
    const destructive: ToolDef<{ msg: string }, { echo: string }> = {
      ...echoTool,
      id: 'test.destructive',
      requiresConfirmation: true,
    };
    const ctx = makeCtx();
    await expect(runTool(destructive, { msg: 'hi' }, ctx)).rejects.toBeInstanceOf(
      ConfirmationRequiredError,
    );
  });

  it('el error de validación dice qué campos fallan, en español', async () => {
    const ctx = makeCtx();
    await expect(runTool(echoTool, { texto: 'x' }, ctx)).rejects.toThrow(
      /Datos inválidos para test_echo.*msg: es obligatorio.*texto/s,
    );
  });

  it('preflight: una propuesta que fallaría al ejecutarse NO llega a pedir confirmación', async () => {
    const preflight = vi
      .fn()
      .mockRejectedValue(new ValidationError('«hora» no es un campo de fecha'));
    const guarded: ToolDef<{ msg: string }, { echo: string }> = {
      ...echoTool,
      id: 'test.preflight_bad',
      requiresConfirmation: true,
      preflight,
    };
    await expect(runTool(guarded, { msg: 'hi' }, makeCtx())).rejects.toBeInstanceOf(
      ValidationError,
    );
    expect(preflight).toHaveBeenCalledOnce();
  });

  it('preflight: si pasa, la tarjeta de confirmación sale igual', async () => {
    const preflight = vi.fn().mockResolvedValue(undefined);
    const guarded: ToolDef<{ msg: string }, { echo: string }> = {
      ...echoTool,
      id: 'test.preflight_ok',
      requiresConfirmation: true,
      preflight,
    };
    await expect(runTool(guarded, { msg: 'hi' }, makeCtx())).rejects.toBeInstanceOf(
      ConfirmationRequiredError,
    );
    expect(preflight).toHaveBeenCalledOnce();
  });

  it('preflight: ya aprobada, no se vuelve a correr', async () => {
    const preflight = vi.fn().mockResolvedValue(undefined);
    const guarded: ToolDef<{ msg: string }, { echo: string }> = {
      ...echoTool,
      id: 'test.preflight_confirmed',
      requiresConfirmation: true,
      preflight,
    };
    await runTool(guarded, { msg: 'hi' }, makeCtx(), { confirmed: true });
    expect(preflight).not.toHaveBeenCalled();
  });

  it('proceeds when confirmed: true is passed', async () => {
    const destructive: ToolDef<{ msg: string }, { echo: string }> = {
      ...echoTool,
      id: 'test.destructive2',
      requiresConfirmation: true,
    };
    const ctx = makeCtx();
    const result = await runTool(destructive, { msg: 'hi' }, ctx, { confirmed: true });
    expect(result).toEqual({ echo: 'hi' });
  });

  it('throws ValidationError when handler returns invalid output (no leak)', async () => {
    const bad: ToolDef<{ msg: string }, { echo: string }> = {
      ...echoTool,
      id: 'test.bad',
      handler: async () => ({ echo: 123 }) as unknown as { echo: string },
    };
    const ctx = makeCtx();
    await expect(runTool(bad, { msg: 'hi' }, ctx)).rejects.toThrow(/Invalid output from test\.bad/);
    // Confirm the thrown error message does NOT contain the rejected value (123)
    try {
      await runTool(bad, { msg: 'hi' }, ctx);
    } catch (e) {
      expect((e as Error).message).not.toContain('123');
    }
  });

  it('throws ValidationError when required scopes are missing', async () => {
    const scoped: ToolDef<{ msg: string }, { echo: string }> = {
      ...echoTool,
      id: 'test.scoped',
      requiredScopes: [{ provider: 'google', scopes: ['gmail.readonly'] }],
    };
    const ctx = makeCtx();
    (ctx.integrations.hasScopes as ReturnType<typeof vi.fn>).mockResolvedValueOnce(false);
    await expect(runTool(scoped, { msg: 'hi' }, ctx)).rejects.toBeInstanceOf(ValidationError);
  });

  describe('required scopes with several Google accounts', () => {
    const scopedTool = (
      write: boolean,
    ): ToolDef<{ msg: string; account?: string }, { echo: string }> => ({
      id: write ? 'test.scoped_write' : 'test.scoped_read',
      description: 'scoped',
      inputSchema: z.object({ msg: z.string(), account: z.string().optional() }),
      outputSchema: z.object({ echo: z.string() }),
      requiredScopes: [
        { provider: 'google', scopes: ['gmail.readonly'], ...(write ? { write: true } : {}) },
      ],
      handler: async (input) => ({ echo: input.msg }),
    });
    const accounts = [
      {
        id: 'a1',
        email: 'yo@x.co',
        label: null,
        isPrimary: true,
        shared: false,
        scopes: [],
        mine: true,
      },
      {
        id: 'c1',
        email: 'ana@x.co',
        label: null,
        isPrimary: false,
        shared: true,
        scopes: [],
        mine: false,
      },
    ];

    it('checks the scopes on the account the call names, not on the primary one', async () => {
      const ctx = makeCtx();
      const hasScopes = ctx.integrations.hasScopes as ReturnType<typeof vi.fn>;
      await runTool(scopedTool(false), { msg: 'hi', account: ' ventas@x.co ' }, ctx);
      expect(hasScopes).toHaveBeenCalledWith('google', ['gmail.readonly'], {
        account: 'ventas@x.co',
      });
    });

    it('without an account it keeps checking the default one (no options)', async () => {
      const ctx = makeCtx();
      const hasScopes = ctx.integrations.hasScopes as ReturnType<typeof vi.fn>;
      await runTool(scopedTool(false), { msg: 'hi' }, ctx);
      expect(hasScopes).toHaveBeenCalledWith('google', ['gmail.readonly'], undefined);
    });

    it('a write tool asks for own accounts only, and refuses a shared one with a clear error', async () => {
      const ctx = makeCtx();
      ctx.integrations.listAccounts = vi.fn().mockResolvedValue(accounts);
      const hasScopes = ctx.integrations.hasScopes as ReturnType<typeof vi.fn>;
      hasScopes.mockResolvedValueOnce(false);
      await expect(
        runTool(scopedTool(true), { msg: 'hi', account: 'ana@x.co' }, ctx),
      ).rejects.toThrow(/la compartió otra persona/);
      expect(hasScopes).toHaveBeenCalledWith('google', ['gmail.readonly'], {
        account: 'ana@x.co',
        write: true,
      });
    });

    it('a person with only shared accounts is told to pass `account` to read, and cannot write', async () => {
      const ctx = makeCtx();
      ctx.integrations.listAccounts = vi.fn().mockResolvedValue([accounts[1]]);
      const hasScopes = ctx.integrations.hasScopes as ReturnType<typeof vi.fn>;
      hasScopes.mockResolvedValue(false);
      await expect(runTool(scopedTool(false), { msg: 'hi' }, ctx)).rejects.toThrow(
        /pasa «account» con una de estas: ana@x.co/,
      );
      await expect(runTool(scopedTool(true), { msg: 'hi' }, ctx)).rejects.toThrow(
        /sólo se puede leer/,
      );
    });
  });
});
