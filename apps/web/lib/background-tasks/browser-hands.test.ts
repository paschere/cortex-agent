import { describe, expect, it } from 'vitest';
import { browserHandFrom, browserHandId, isBrowserHand, withBrowserHand } from './browser-hands';
import { applyDecisions } from './resume';
import { approvalsNote, openApprovals, readyToResume } from './status';

describe('la pestaña pide manos en una tarea en segundo plano', () => {
  it('ask_person, request_secret y la mano levantada sola son paradas', () => {
    expect(
      browserHandFrom(
        'browser.ask_person',
        { sessionId: 's1', reason: 'x' },
        {
          ok: true,
          sessionId: 's1',
          reason: 'Marca «no soy un robot»',
        },
      ),
    ).toMatchObject({ id: 'browser:s1', summary: expect.stringMatching(/no soy un robot/) });
    expect(
      browserHandFrom(
        'browser.request_secret',
        { sessionId: 's1' },
        {
          ok: true,
          label: 'Contraseña DIAN',
        },
      )?.summary,
    ).toMatch(/«Contraseña DIAN»/);
    expect(
      browserHandFrom(
        'browser.act',
        { sessionId: 's1' },
        {
          ok: false,
          waitingForPerson: 'No logro avanzar en esta página',
        },
      )?.id,
    ).toBe('browser:s1');
  });

  it('un paso normal, un error o algo fuera del navegador no paran nada', () => {
    expect(browserHandFrom('browser.act', { sessionId: 's1' }, { ok: true })).toBeNull();
    expect(
      browserHandFrom('browser.ask_person', { sessionId: 's1' }, { __error: true }),
    ).toBeNull();
    expect(
      browserHandFrom('browser.open_page', {}, { __queued_for_approval: true, sessionId: 's' }),
    ).toBeNull();
    expect(browserHandFrom('gmail.send_message', {}, { waitingForPerson: 'x' })).toBeNull();
  });

  it('una mano nueva de la misma pestaña reemplaza a la vieja y vuelve a parar la tarea', () => {
    const first = withBrowserHand([], {
      id: browserHandId('s1'),
      toolId: 'browser.ask_person',
      summary: 'captcha',
    });
    const answered = applyDecisions(first, { 'browser:s1': { decision: 'approved' } });
    expect(readyToResume(answered)).toBe(true);
    const again = withBrowserHand(answered, {
      id: browserHandId('s1'),
      toolId: 'browser.request_secret',
      summary: 'clave',
    });
    expect(again).toHaveLength(1);
    expect(openApprovals(again)).toHaveLength(1);
  });

  it('al seguir, el modelo sabe que debe mirar la página, o que la persona no pudo', () => {
    const done = approvalsNote([
      {
        id: 'browser:s1',
        toolId: 'browser.ask_person',
        summary: 'captcha',
        decision: 'approved',
        note: 'la persona devolvió el control',
      },
    ]);
    expect(done).toMatch(/browser\.read_page/);
    const skipped = approvalsNote([
      {
        id: 'browser:s1',
        toolId: 'browser.ask_person',
        summary: 'captcha',
        decision: 'declined',
        note: 'la pestaña ya se había cerrado',
      },
    ]);
    expect(skipped).toMatch(/NO hizo el paso/);
    expect(isBrowserHand('browser:s1')).toBe(true);
    expect(isBrowserHand('8c1d…')).toBe(false);
  });
});
