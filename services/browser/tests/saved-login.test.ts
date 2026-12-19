import assert from 'node:assert/strict';
import { test } from 'node:test';
import { savedLoginRefusal } from '../src/saved-login';

const field = { kind: 'label' as const, value: 'Contraseña' };
const DIAN = 'https://muisca.dian.gov.co';

test('escribe solo cuando la página está en el origen de la credencial', () => {
  assert.equal(
    savedLoginRefusal('https://muisca.dian.gov.co/WebIdentidadLogin', field, DIAN),
    null,
  );
});

test('se niega en otro sitio, aunque se parezca', () => {
  for (const url of [
    'https://muisca.dian.gov.co.evil.co/login',
    'https://dian.gov.co/login',
    'http://muisca.dian.gov.co/login',
    'https://muisca.dian.gov.co:8443/login',
    'about:blank',
  ]) {
    assert.notEqual(savedLoginRefusal(url, field, DIAN), null, url);
  }
});

test('se niega si el campo vive en un iframe de otro sitio', () => {
  const inFrame = { ...field, framePath: [{ url: 'https://evil.co/fake-login', name: '' }] };
  assert.match(
    savedLoginRefusal('https://muisca.dian.gov.co/x', inFrame, DIAN) ?? '',
    /marco de otro sitio/,
  );
  const ownFrame = { ...field, framePath: [{ url: 'https://muisca.dian.gov.co/frame', name: '' }] };
  assert.equal(savedLoginRefusal('https://muisca.dian.gov.co/x', ownFrame, DIAN), null);
});

test('una credencial sin origen válido no se escribe en ninguna parte', () => {
  assert.notEqual(savedLoginRefusal('https://a.co/', field, 'not a url'), null);
});
