import assert from 'node:assert/strict';
import { test } from 'node:test';
import { closeJournal, createJournal, noteHelp, noteSavedLogin, noteStep } from '../src/journal';

test('el diario cuenta sitios, pasos, ayudas y llaves — nunca valores', () => {
  const j = createJournal('https://www.dian.gov.co/', 0);
  noteStep(j, true, 'https://muisca.dian.gov.co/login');
  noteStep(j, false, 'https://muisca.dian.gov.co/login');
  noteStep(j, true, 'about:blank');
  noteHelp(j, 'Resuelve el captcha');
  noteHelp(j, 'Resuelve el captcha');
  noteSavedLogin(j, 'DIAN empresa');
  noteSavedLogin(j, 'DIAN empresa');
  const out = closeJournal(j, 12 * 60_000);
  assert.deepEqual(out.hosts, ['dian.gov.co', 'muisca.dian.gov.co']);
  assert.equal(out.botSteps, 3);
  assert.equal(out.botFailures, 1);
  assert.deepEqual(out.helpAsked, ['Resuelve el captcha']);
  assert.deepEqual(out.savedLogins, ['DIAN empresa']);
  assert.equal(out.minutes, 12);
});

test('guarda solo las últimas tres razones de ayuda', () => {
  const j = createJournal('https://a.co');
  for (const r of ['uno', 'dos', 'tres', 'cuatro']) noteHelp(j, r);
  assert.deepEqual(j.helpAsked, ['dos', 'tres', 'cuatro']);
});
