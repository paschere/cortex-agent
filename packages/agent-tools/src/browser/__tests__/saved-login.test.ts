import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolContext } from '../../index';
const transport = vi.hoisted(() => ({
  read: vi.fn(),
  act: vi.fn(),
  control: vi.fn(),
  fillSavedLogin: vi.fn(),
}));
const vault = vi.hoisted(() => ({ list: vi.fn(), unlock: vi.fn() }));
vi.mock('../client', () => ({ createHttpTransport: () => transport }));
vi.mock('../credentials', async (orig) => ({
  ...(await orig<typeof import('../credentials')>()),
  listCredentials: vault.list,
  unlockForRun: vault.unlock,
}));
import { browserReadPage, browserUseSavedLogin } from '../live';
import type { SnapshotEntry } from '../types';
import { emptySnapshot } from './fixtures';

const SITE = 'https://muisca.dian.gov.co';
function input(ref: string, name: string, type: string | null = null): SnapshotEntry {
  return {
    ref,
    role: 'textbox',
    name,
    tag: 'input',
    type,
    disabled: false,
    value: null,
    targets: [{ kind: 'label', value: name }],
  };
}
const loginPage = emptySnapshot({
  url: `${SITE}/WebIdentidadLogin`,
  elements: [input('e1', 'Usuario'), input('e2', 'Contraseña', 'password')],
});
const dian = {
  id: '11111111-1111-4111-8111-111111111111',
  label: 'DIAN empresa',
  host: SITE,
  fieldNames: ['usuario', 'clave'],
  createdAt: '',
  lastUsedAt: null,
};

function ctxAs(role: string): ToolContext {
  const db = {
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: { role }, error: null }) }),
      }),
    }),
  };
  return { organizationId: 'org-a', userId: 'person-a', logger: {}, db } as unknown as ToolContext;
}

const fields = [
  { field: 'usuario', ref: 'e1', name: 'Usuario' },
  { field: 'clave', ref: 'e2', name: 'Contraseña' },
];

beforeEach(() => {
  vi.clearAllMocks();
  transport.read.mockResolvedValue({ ok: true, data: loginPage });
  transport.fillSavedLogin.mockResolvedValue({ ok: true, data: { ok: true, filled: 2 } });
  vault.list.mockResolvedValue([dian, { ...dian, id: 'x', host: 'https://otro.co' }]);
  vault.unlock.mockResolvedValue({ usuario: '900123', clave: 'super-secreta' });
});

describe('entrar con la llave guardada', () => {
  it('escribe la llave del sitio sin que el valor salga en la respuesta', async () => {
    const out = await browserUseSavedLogin.handler({ sessionId: 's1', fields }, ctxAs('org_admin'));
    expect(out.ok).toBe(true);
    expect(out.filled).toEqual(['usuario', 'clave']);
    expect(vault.unlock).toHaveBeenCalledWith(expect.anything(), dian.id, SITE);
    const [, fills, origin] = transport.fillSavedLogin.mock.calls[0] ?? [];
    expect(origin).toBe(SITE);
    expect(fills).toHaveLength(2);
    expect(JSON.stringify(out)).not.toContain('super-secreta');
    expect(JSON.stringify(out)).not.toContain('900123');
    expect(browserUseSavedLogin.outputSchema.safeParse(out).success).toBe(true);
  });

  it('nadie que no administre la empresa usa sus llaves', async () => {
    const out = await browserUseSavedLogin.handler({ sessionId: 's1', fields }, ctxAs('member'));
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/administrador/);
    expect(vault.unlock).not.toHaveBeenCalled();
  });

  it('sin llave para ESTE sitio no abre ninguna', async () => {
    transport.read.mockResolvedValue({
      ok: true,
      data: { ...loginPage, url: 'https://muisca.dian.gov.co.evil.co/login' },
    });
    const out = await browserUseSavedLogin.handler({ sessionId: 's1', fields }, ctxAs('org_admin'));
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/request_secret/);
    expect(vault.unlock).not.toHaveBeenCalled();
  });

  it('se niega en el Chrome de la persona', async () => {
    const out = await browserUseSavedLogin.handler(
      { sessionId: 'chr_0123456789abcdef', fields },
      ctxAs('org_admin'),
    );
    expect(out.ok).toBe(false);
    expect(vault.unlock).not.toHaveBeenCalled();
  });

  it('un dato que la llave no tiene no se inventa', async () => {
    const out = await browserUseSavedLogin.handler(
      { sessionId: 's1', fields: [{ field: 'pin', ref: 'e2', name: 'Contraseña' }] },
      ctxAs('org_admin'),
    );
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/usuario, clave/);
  });

  it('si el servicio se niega (otro origen al escribir), lo dice', async () => {
    transport.fillSavedLogin.mockResolvedValue({
      ok: true,
      data: { ok: false, filled: 0, error: 'la página ya no está en el sitio' },
    });
    const out = await browserUseSavedLogin.handler({ sessionId: 's1', fields }, ctxAs('org_admin'));
    expect(out.ok).toBe(false);
    expect(out.message).toMatch(/No escribí la llave/);
  });

  it('leer la página de login le cuenta al administrador que hay llave', async () => {
    const out = await browserReadPage.handler({ sessionId: 's1' }, ctxAs('org_admin'));
    expect(out.savedLogins).toEqual([
      { id: dian.id, label: 'DIAN empresa', fields: ['usuario', 'clave'] },
    ]);
    const member = await browserReadPage.handler({ sessionId: 's1' }, ctxAs('member'));
    expect(member.savedLogins).toBeUndefined();
  });
});
