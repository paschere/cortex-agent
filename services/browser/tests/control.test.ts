import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createControl,
  idleLifetimeMs,
  releaseControl,
  requestHelp,
  secretSettled,
  takeControl,
  waitingForPerson,
  wantSecret,
} from '../src/control';

const BASE = 5 * 60_000;
const WAIT = 20 * 60_000;
const target = { kind: 'label' as const, value: 'Contraseña' };

test('una pestaña que nadie espera vive el reloj normal', () => {
  assert.equal(idleLifetimeMs(createControl(), BASE, WAIT), BASE);
  assert.equal(idleLifetimeMs(undefined, BASE, WAIT), BASE);
});

test('pedir ayuda, pedir una clave o conducir alarga la vida de la pestaña', () => {
  const asked = requestHelp(createControl(), 'escribe el código del celular');
  assert.equal(waitingForPerson(asked), true);
  assert.equal(idleLifetimeMs(asked, BASE, WAIT), WAIT);

  const secret = wantSecret(createControl(), 'Contraseña del portal', target);
  assert.equal(idleLifetimeMs(secret, BASE, WAIT), WAIT);

  const driving = takeControl(createControl());
  assert.equal(idleLifetimeMs(driving, BASE, WAIT), WAIT);
});

test('al devolver el volante vuelve sola al reloj normal', () => {
  const back = releaseControl(takeControl(requestHelp(createControl(), 'captcha')));
  assert.equal(waitingForPerson(back), false);
  assert.equal(idleLifetimeMs(back, BASE, WAIT), BASE);
  const filled = secretSettled(wantSecret(createControl(), 'Clave', target));
  assert.equal(idleLifetimeMs(filled, BASE, WAIT), BASE);
});

test('una pestaña sostenida más que la espera conserva su sostén', () => {
  const asked = requestHelp(createControl(), 'captcha');
  assert.equal(idleLifetimeMs(asked, 2 * 60 * 60_000, WAIT), 2 * 60 * 60_000);
});
