import { describe, expect, it } from 'vitest';
import { localTarget, screenOfPath } from './local-nav';

const here = { origin: 'https://cortex.test', search: '?workspace=w1&p=x' };
const screens = ['tablero', 'vuelo'];

describe('pasar de pantalla sin ir al servidor', () => {
  it('lee la pantalla de la dirección', () => {
    expect(screenOfPath('/apps/op', '/apps/op/vuelo')).toBe('vuelo');
    expect(screenOfPath('/apps/op', '/apps/op/vuelo/')).toBe('vuelo');
    expect(screenOfPath('/apps/op', '/apps/op')).toBeNull();
    expect(screenOfPath('/apps/op', '/apps/opera/vuelo')).toBeNull();
    expect(screenOfPath('/apps/op', '/apps/op/a/b')).toBeNull();
    expect(screenOfPath('/apps/op', '/apps/op/%E0%A4%A')).toBeNull();
  });
  it('conserva la empresa y lo prellenado, no los parámetros de la pantalla anterior', () => {
    expect(localTarget('/apps/op', '/apps/op/vuelo?pre=abc', screens, here)).toEqual({
      screen: 'vuelo',
      href: '/apps/op/vuelo?pre=abc&workspace=w1',
    });
    expect(localTarget('/apps/op', '/apps/op/tablero', screens, here)?.href).toBe(
      '/apps/op/tablero?workspace=w1',
    );
  });
  it('lo que no es una pantalla con código de esta app navega como siempre', () => {
    expect(localTarget('/apps/op', '/apps/op/edit', screens, here)).toBeNull();
    expect(localTarget('/apps/op', '/apps/pf/vuelo', screens, here)).toBeNull();
    expect(localTarget('/apps/op', 'https://otro.test/apps/op/vuelo', screens, here)).toBeNull();
  });
});
