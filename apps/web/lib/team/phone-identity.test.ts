import { describe, expect, it } from 'vitest';
import {
  invitePhone,
  isPhoneEmail,
  loginIdentifier,
  phoneEmail,
  phoneInviteMessage,
  phoneOfEmail,
  showPhone,
} from './phone-identity';

describe('identidad por celular', () => {
  it('completa el 57 sólo a un celular colombiano sin indicativo', () => {
    expect(invitePhone('300 111 2233')).toBe('573001112233');
    expect(invitePhone('+57 300-111-2233')).toBe('573001112233');
    expect(invitePhone('+1 415 555 0100')).toBe('14155550100');
    expect(invitePhone('1234')).toBeNull();
    expect(invitePhone('0300 111 2233')).toBeNull();
  });
  it('el correo sintético va a un dominio que no existe y se lee de vuelta', () => {
    const email = phoneEmail('573001112233');
    expect(email.endsWith('.invalid')).toBe(true);
    expect(isPhoneEmail(email.toUpperCase())).toBe(true);
    expect(phoneOfEmail(email)).toBe('573001112233');
    expect(phoneOfEmail('ana@empresa.co')).toBeNull();
  });
  it('en la entrada, un celular se vuelve su correo y un correo queda igual', () => {
    expect(loginIdentifier('300 111 2233')).toBe(phoneEmail('573001112233'));
    expect(loginIdentifier(' ana@empresa.co ')).toBe('ana@empresa.co');
    expect(loginIdentifier('ana')).toBe('ana');
  });
  it('el mensaje trae el enlace, el usuario y la clave', () => {
    const text = phoneInviteMessage({
      name: 'Marta Gómez',
      inviterName: 'Mateo',
      companyName: 'Transportes Andinos',
      acceptUrl: 'https://cortex.app/accept-invitation/abc',
      phone: '573001112233',
      password: 'ABCD-efgh-2345',
    });
    expect(text).toContain('Hola, Marta.');
    expect(text).toContain('https://cortex.app/accept-invitation/abc');
    expect(text).toContain(showPhone('573001112233'));
    expect(text).toContain('ABCD-efgh-2345');
  });
});
