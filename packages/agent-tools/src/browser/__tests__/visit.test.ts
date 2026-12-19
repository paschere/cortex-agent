import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolContext } from '../../index';
const transport = vi.hoisted(() => ({ closeSession: vi.fn() }));
vi.mock('../client', () => ({ createHttpTransport: () => transport }));
import { browserClosePage } from '../live';
import { parseVisit } from '../visit';

const inserted: Record<string, unknown>[] = [];
const ctx = {
  organizationId: 'org-a',
  userId: '00000000-0000-4000-8000-000000000001',
  agentId: '00000000-0000-4000-8000-000000000002',
  conversationId: '00000000-0000-4000-8000-000000000003',
  logger: {},
  db: {
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        inserted.push(row);
        return { error: null };
      },
    }),
  },
} as unknown as ToolContext;

const journal = {
  startedAt: 1,
  hosts: ['dian.gov.co'],
  botSteps: 9,
  botFailures: 1,
  humanTook: 1,
  helpAsked: ['Resuelve el captcha'],
  secretsTyped: 1,
  savedLogins: [],
  minutes: 7,
};

beforeEach(() => {
  inserted.length = 0;
  vi.clearAllMocks();
});

describe('la visita queda en una línea de /actividad', () => {
  it('cerrar la pestaña guarda una fila browser.visit con el diario', async () => {
    transport.closeSession.mockResolvedValue(journal);
    expect(await browserClosePage.handler({ sessionId: 's1' }, ctx)).toEqual({ ok: true });
    expect(inserted).toHaveLength(1);
    const row = inserted[0] as { tool_id: string; metadata: { detail: { result: unknown } } };
    expect(row.tool_id).toBe('browser.visit');
    expect(row.metadata.detail.result).toMatchObject({ hosts: ['dian.gov.co'], botSteps: 9 });
  });

  it('un servicio viejo sin diario no escribe nada', async () => {
    transport.closeSession.mockResolvedValue(null);
    await browserClosePage.handler({ sessionId: 's1' }, ctx);
    expect(inserted).toHaveLength(0);
  });

  it('no se fía de la forma: sin sitios no es visita, y los números raros son cero', () => {
    expect(parseVisit({ hosts: [] })).toBeNull();
    expect(parseVisit('x')).toBeNull();
    expect(parseVisit({ hosts: ['a.co'], botSteps: 'mucho', minutes: -3 })).toMatchObject({
      botSteps: 0,
      minutes: 0,
    });
  });
});
