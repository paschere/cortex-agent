import { describe, expect, it } from 'vitest';
import {
  RaisedHands,
  STALL_ASK,
  STALL_WARN,
  StallTracker,
  challengeIn,
  isChallengeElement,
  stallMessage,
} from '../live-guard';
import type { PageSnapshot, SnapshotEntry } from '../types';

function el(
  ref: string,
  role: string,
  name: string,
  frame?: string,
  value: string | null = null,
): SnapshotEntry {
  return {
    ref,
    role,
    name,
    tag: role === 'link' ? 'a' : 'button',
    type: null,
    disabled: false,
    value,
    targets: [
      {
        kind: 'role',
        value: role,
        name,
        ...(frame ? { framePath: [{ url: frame, name: '' }] } : {}),
      },
    ],
  };
}

function page(over: Partial<PageSnapshot> = {}): PageSnapshot {
  return {
    url: 'https://portal.gov.co/login',
    title: 'Ingreso',
    headings: [],
    alerts: [],
    text: 'Ingrese su usuario y contraseña',
    elements: [el('e1', 'textbox', 'Usuario'), el('e2', 'button', 'Ingresar')],
    ...over,
  };
}

describe('el captcha lo ve la herramienta, no la memoria del modelo', () => {
  it('una página normal no es un captcha', () => {
    expect(challengeIn(page())).toBeNull();
  });

  it('la casilla de reCAPTCHA dentro de su iframe es un captcha', () => {
    const p = page({
      elements: [
        ...page().elements,
        el('e3', 'checkbox', 'No soy un robot', 'https://www.google.com/recaptcha/api2/anchor'),
      ],
    });
    expect(challengeIn(p)?.kind).toBe('captcha');
    expect(isChallengeElement(p.elements[2] as SnapshotEntry)).toBe(true);
  });

  it('hCaptcha y Turnstile también', () => {
    for (const frame of [
      'https://newassets.hcaptcha.com/captcha/v1/abc/static/hcaptcha.html',
      'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/if/ov2',
    ]) {
      expect(
        challengeIn(page({ elements: [el('e1', 'checkbox', 'Verify', frame)] })),
        frame,
      ).not.toBeNull();
    }
  });

  it('el sello invisible de reCAPTCHA v3 (solo enlaces) NO es un captcha', () => {
    const p = page({
      elements: [
        ...page().elements,
        el('e3', 'link', 'Privacidad', 'https://www.google.com/recaptcha/api2/anchor'),
        el('e4', 'link', 'Términos', 'https://www.google.com/recaptcha/api2/anchor'),
      ],
    });
    expect(challengeIn(p)).toBeNull();
    expect(isChallengeElement(p.elements[2] as SnapshotEntry)).toBe(false);
  });

  it('la pantalla de espera de Cloudflare es una verificación de página entera', () => {
    expect(challengeIn(page({ title: 'Just a moment...', elements: [] }))?.kind).toBe(
      'interstitial',
    );
    expect(
      challengeIn(
        page({ title: 'Portal', text: 'Verifying you are human. This may take a few seconds.' }),
      )?.kind,
    ).toBe('captcha');
  });

  it('«captcha incorrecto» del propio portal no levanta la mano: es trabajo de leer', () => {
    expect(
      challengeIn(
        page({ alerts: ['Captcha incorrecto'], text: 'Captcha incorrecto, intente de nuevo' }),
      ),
    ).toBeNull();
  });
});

describe('la mano se levanta una vez por página', () => {
  it('no vuelve a pedir por el mismo captcha ya resuelto, sí en otra página', () => {
    const hands = new RaisedHands();
    expect(hands.first('s1', 'https://portal.gov.co/login?x=1')).toBe(true);
    expect(hands.first('s1', 'https://portal.gov.co/login?x=2')).toBe(false);
    expect(hands.first('s1', 'https://portal.gov.co/pago')).toBe(true);
    expect(hands.first('s2', 'https://portal.gov.co/login')).toBe(true);
    hands.forget('s1');
    expect(hands.first('s1', 'https://portal.gov.co/login')).toBe(true);
  });

  it('olvida con el tiempo', () => {
    let now = 0;
    const hands = new RaisedHands(1_000, () => now);
    expect(hands.first('s1', 'https://a.co/')).toBe(true);
    now = 2_000;
    expect(hands.first('s1', 'https://a.co/')).toBe(true);
  });
});

describe('el atasco se cuenta', () => {
  it('el mismo clic sin efecto suma, hasta avisar y luego pedir ayuda', () => {
    const t = new StallTracker();
    const p = page();
    let count = 0;
    for (let i = 0; i < STALL_ASK; i += 1) {
      t.seen('s1', p);
      count = t.record('s1', 'click', true, p);
    }
    expect(count).toBe(STALL_ASK);
    expect(stallMessage(STALL_WARN)).toMatch(/No repitas/);
    expect(stallMessage(STALL_ASK)).toMatch(/Ya le pedí ayuda/);
    expect(stallMessage(1)).toBeNull();
  });

  it('un paso que mueve la página reinicia el conteo', () => {
    const t = new StallTracker();
    const p = page();
    t.seen('s1', p);
    expect(t.record('s1', 'click', true, p)).toBe(1);
    t.seen('s1', p);
    expect(t.record('s1', 'click', true, page({ url: 'https://portal.gov.co/inicio' }))).toBe(0);
  });

  it('escribir en un campo cambia la huella (el valor cuenta)', () => {
    const t = new StallTracker();
    const before = page();
    const after = page({
      elements: [
        el('e1', 'textbox', 'Usuario', undefined, 'mateo'),
        el('e2', 'button', 'Ingresar'),
      ],
    });
    t.seen('s1', before);
    expect(t.record('s1', 'fill', true, after)).toBe(0);
  });

  it('un gesto que falla cuenta aunque la página cambie', () => {
    const t = new StallTracker();
    t.seen('s1', page());
    expect(t.record('s1', 'click', false, page({ text: 'otra cosa' }))).toBe(1);
  });

  it('esperar o desplazarse no suma ni reinicia', () => {
    const t = new StallTracker();
    const p = page();
    t.seen('s1', p);
    t.record('s1', 'click', true, p);
    t.record('s1', 'click', true, p);
    expect(t.record('s1', 'wait', true, p)).toBe(2);
    expect(t.record('s1', 'scroll', true, page({ text: 'más abajo' }))).toBe(2);
    t.reset('s1');
    expect(t.record('s1', 'click', true, p)).toBe(0);
  });
});
