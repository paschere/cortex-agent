/**
 * ENTRAR CON EL CELULAR, SIN CORREO (0265).
 *
 * Mucha gente de campo y de operación no usa correo. Las cuentas de Cortex sí
 * necesitan uno (better-auth), así que quien entra invitado por WhatsApp
 * recibe un correo SINTÉTICO hecho de su número, en un dominio reservado que
 * no existe (`.invalid`, RFC 2606): nadie puede recibir correo ahí, ningún
 * correo sale hacia él, y nunca choca con una dirección real.
 *
 * La persona nunca lo ve: inicia sesión escribiendo su celular, y la pantalla
 * de entrada lo traduce (`loginIdentifier`). Sin dependencias, para que la use
 * también el navegador.
 */

export const PHONE_EMAIL_DOMAIN = 'celular.cortex.invalid';

/**
 * El número para invitar, en E.164 sin «+». Un celular colombiano escrito sin
 * indicativo (10 dígitos que empiezan por 3) se completa con 57; cualquier otra
 * cosa ambigua se rechaza: adivinar aquí vincularía el número de otra persona.
 */
export function invitePhone(raw: string | null | undefined): string | null {
  const digits = String(raw ?? '').replace(/\D/g, '');
  if (/^3\d{9}$/.test(digits)) return `57${digits}`;
  if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) return null;
  return digits;
}

export function phoneEmail(e164: string): string {
  return `${e164}@${PHONE_EMAIL_DOMAIN}`;
}

export function isPhoneEmail(email: string | null | undefined): boolean {
  return String(email ?? '')
    .trim()
    .toLowerCase()
    .endsWith(`@${PHONE_EMAIL_DOMAIN}`);
}

/** El número de un correo sintético, o null. */
export function phoneOfEmail(email: string | null | undefined): string | null {
  if (!isPhoneEmail(email)) return null;
  const local = String(email).split('@')[0] ?? '';
  return /^\d{8,15}$/.test(local) ? local : null;
}

/** Lo que escribió en «correo o celular» → el correo con el que se entra. */
export function loginIdentifier(raw: string): string {
  const value = raw.trim();
  if (value.includes('@')) return value;
  const phone = invitePhone(value);
  return phone ? phoneEmail(phone) : value;
}

/** Cómo se muestra: «+57 300 111 2233» para Colombia, «+<dígitos>» para lo demás. */
export function showPhone(e164: string): string {
  const m = /^57(3\d{2})(\d{3})(\d{4})$/.exec(e164);
  return m ? `+57 ${m[1]} ${m[2]} ${m[3]}` : `+${e164}`;
}

/**
 * El mensaje que quien invita manda desde SU WhatsApp. No sale del número de
 * la empresa: escribirle primero a un número desde una línea de empresa es la
 * forma más rápida de que WhatsApp la bloquee, y además lo correcto es que la
 * invitación llegue de alguien que la persona conoce.
 */
export function phoneInviteMessage(input: {
  name: string | null;
  inviterName: string;
  companyName: string;
  acceptUrl: string;
  phone: string;
  password: string | null;
}): string {
  const hi = input.name ? `Hola, ${input.name.split(/\s+/)[0]}.` : 'Hola.';
  return [
    `${hi} Te agregué a Cortex, el asistente de ${input.companyName}. Desde ahí registras tu trabajo y ves tu día, también por WhatsApp.`,
    '',
    `1. Entra aquí: ${input.acceptUrl}`,
    `2. Usuario: tu celular, ${showPhone(input.phone)}`,
    input.password ? `3. Clave temporal: ${input.password} (la cambias al entrar)` : null,
    '',
    `— ${input.inviterName}`,
  ]
    .filter((l): l is string => l !== null)
    .join('\n');
}
