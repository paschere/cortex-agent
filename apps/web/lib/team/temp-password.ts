import 'server-only';
import { randomInt } from 'node:crypto';
import { auth, pool } from '../auth';

/**
 * CONTRASEÑA TEMPORAL: para quien no recibe (o no lee) el correo.
 *
 * Quien invita puede pedir que Cortex le CREE la cuenta a la persona con una
 * contraseña temporal, y se la entrega por donde quiera (WhatsApp, en
 * persona). Las reglas, todas a favor de la persona invitada:
 *
 *   - Sólo para correos SIN cuenta en Cortex. A quien ya tiene cuenta nunca se
 *     le toca la contraseña: entra con la suya y acepta la invitación.
 *   - Se muestra UNA vez y no se guarda en claro (better-auth guarda el hash).
 *   - Vence a los 7 días si no se usa.
 *   - Al entrar con ella, Cortex obliga a cambiarla antes de seguir: quien
 *     invitó deja de conocer la contraseña de verdad.
 *
 * La marca «tiene una temporal pendiente» vive en `ba_verification` con un
 * identificador propio, así que no necesita tabla nueva.
 */

export const TEMP_PASSWORD_DAYS = 7;
const MARK = 'cortex-temp-password:';

/** Sin letras que se confundan al dictarlas (0/O, 1/l/I). */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

export function generateTempPassword(): string {
  const group = () =>
    Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return `${group()}-${group()}-${group()}`;
}

export type TempAccountResult =
  | { ok: true; password: string; expiresAt: string }
  | { ok: false; reason: 'has_account' | 'failed'; message: string };

/**
 * Crea la cuenta con una contraseña temporal. Debe llamarse DESPUÉS de crear la
 * invitación: es la invitación pendiente la que deja pasar el registro
 * (assertMaySignUp en lib/auth.ts) y la que la lleva a la empresa al entrar.
 */
export async function createTempAccount(
  email: string,
  displayName?: string | null,
): Promise<TempAccountResult> {
  const address = email.trim().toLowerCase();
  const { rows } = await pool.query(
    'select 1 from public.ba_user where lower(email) = $1 limit 1',
    [address],
  );
  if (rows.length)
    return {
      ok: false,
      reason: 'has_account',
      message:
        'Ya tiene cuenta en Cortex: que entre con su contraseña de siempre (o «¿Olvidaste tu contraseña?») y acepte la invitación.',
    };
  try {
    const ctx = await auth.$context;
    const password = generateTempPassword();
    const hash = await ctx.password.hash(password);
    const user = await ctx.internalAdapter.createUser({
      email: address,
      name: displayName?.trim().slice(0, 120) || (address.split('@')[0] ?? address),
      // Quien invita escribió el correo y la persona entra con la contraseña que
      // le entregaron: no hay correo de verificación que esperar.
      emailVerified: true,
    });
    await ctx.internalAdapter.linkAccount({
      userId: user.id,
      providerId: 'credential',
      accountId: user.id,
      password: hash,
    });
    const expiresAt = new Date(Date.now() + TEMP_PASSWORD_DAYS * 86_400_000);
    await pool.query(
      `insert into public.ba_verification (id, identifier, value, "expiresAt", "createdAt", "updatedAt")
       values (gen_random_uuid()::text, $1, 'pending', $2, now(), now())`,
      [`${MARK}${user.id}`, expiresAt],
    );
    return { ok: true, password, expiresAt: expiresAt.toISOString() };
  } catch (err) {
    console.error('[temp-password] no se pudo crear la cuenta', err);
    return {
      ok: false,
      reason: 'failed',
      message: 'No se pudo crear la cuenta. La invitación sí quedó: comparte el enlace.',
    };
  }
}

/** ¿Esta cuenta todavía entra con la contraseña temporal? (hay que cambiarla). */
export async function hasPendingTempPassword(baUserId: string): Promise<boolean> {
  const { rows } = await pool.query(
    'select 1 from public.ba_verification where identifier = $1 limit 1',
    [`${MARK}${baUserId}`],
  );
  return rows.length > 0;
}

/** ¿La temporal de este correo ya venció sin usarse? (entonces no deja entrar). */
export async function tempPasswordExpired(email: string): Promise<boolean> {
  const { rows } = await pool.query(
    `select 1 from public.ba_verification v
       join public.ba_user u on v.identifier = $2 || u.id
      where lower(u.email) = lower($1) and v."expiresAt" < now()
      limit 1`,
    [email.trim(), MARK],
  );
  return rows.length > 0;
}

export async function clearTempPassword(baUserId: string): Promise<void> {
  await pool.query('delete from public.ba_verification where identifier = $1', [
    `${MARK}${baUserId}`,
  ]);
}
