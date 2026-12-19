'use server';

/**
 * Lo que hace la pantalla «Acceso de la empresa». Cada acción vuelve a comprobar que
 * quien la pide administra el espacio, y el espacio sale de la sesión: lo único que
 * llega de afuera es lo que se escribe en el formulario y el id del proveedor, que
 * además se comprueba que sea de esta empresa.
 */

import { auth } from '@/lib/auth';
import { authErrorMessage } from '@/lib/auth-error-message';
import {
  providerBelongsTo,
  setRequireSso,
  ssoCallbackUrl,
  viewerUsedProvider,
} from '@/lib/enterprise-access';
import { requireSession } from '@/lib/session';
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';

export type AccessResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const PATH = '/admin/acceso';
const ID_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
const DOMAIN_RE = /^([a-z0-9-]+\.)+[a-z]{2,}$/;

async function admin() {
  const user = await requireSession();
  if (user.role !== 'org_admin')
    throw new Error('Sólo quien administra la empresa puede cambiar cómo se entra.');
  if (user.organization.kind === 'personal')
    throw new Error(
      'El acceso de la empresa se configura en un espacio de empresa, no en el personal.',
    );
  return user;
}

function fail(err: unknown, fallback: string): { ok: false; error: string } {
  if (
    err instanceof Error &&
    /^(Sólo|El acceso|Ese|Escribe|Pega|Falta|El dominio)/.test(err.message)
  )
    return { ok: false, error: err.message };
  return { ok: false, error: authErrorMessage(err, fallback) };
}

function cleanDomains(raw: string): string {
  const list = raw
    .toLowerCase()
    .split(/[,\s]+/)
    .map((d) => d.replace(/^@/, '').trim())
    .filter(Boolean);
  if (!list.length || list.some((d) => !DOMAIN_RE.test(d)))
    throw new Error(
      'El dominio no se entiende. Escribe solo el dominio del correo, por ejemplo empresa.com.',
    );
  return [...new Set(list)].join(',');
}

export interface OidcInput {
  providerId: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  domain: string;
}

/** Microsoft Entra, Okta, Google Workspace…: OIDC con descubrimiento automático. */
export async function registerOidcAction(
  input: OidcInput,
): Promise<AccessResult<{ callbackUrl: string }>> {
  try {
    const user = await admin();
    const providerId = input.providerId.trim().toLowerCase();
    if (!ID_RE.test(providerId))
      throw new Error('Ese nombre corto no sirve: usa minúsculas, números y guiones.');
    const issuer = input.issuer.trim();
    if (!/^https:\/\//.test(issuer))
      throw new Error('Pega la dirección del emisor (issuer), empieza por https://.');
    if (!input.clientId.trim() || !input.clientSecret.trim())
      throw new Error('Falta el id o el secreto de la aplicación que creaste en tu proveedor.');
    await auth.api.registerSSOProvider({
      headers: await headers(),
      body: {
        providerId,
        issuer,
        domain: cleanDomains(input.domain),
        organizationId: user.organization.id,
        oidcConfig: {
          clientId: input.clientId.trim(),
          clientSecret: input.clientSecret.trim(),
          scopes: ['openid', 'email', 'profile'],
          pkce: true,
        },
      },
    });
    revalidatePath(PATH);
    return { ok: true, callbackUrl: ssoCallbackUrl(providerId, 'oidc') };
  } catch (err) {
    return fail(err, 'No se pudo conectar el proveedor. Revisa el emisor, el id y el secreto.');
  }
}

export interface SamlInput {
  providerId: string;
  issuer: string;
  entryPoint: string;
  cert: string;
  domain: string;
}

/** SAML (ADFS, OneLogin, JumpCloud…): la dirección de entrada y el certificado del proveedor. */
export async function registerSamlAction(
  input: SamlInput,
): Promise<AccessResult<{ callbackUrl: string }>> {
  try {
    const user = await admin();
    const providerId = input.providerId.trim().toLowerCase();
    if (!ID_RE.test(providerId))
      throw new Error('Ese nombre corto no sirve: usa minúsculas, números y guiones.');
    const entryPoint = input.entryPoint.trim();
    if (!/^https:\/\//.test(entryPoint))
      throw new Error('Pega la dirección de inicio de sesión SAML, empieza por https://.');
    if (!/BEGIN CERTIFICATE|^[A-Za-z0-9+/=\s]{200,}$/.test(input.cert.trim()))
      throw new Error(
        'Pega el certificado del proveedor (el texto que empieza con BEGIN CERTIFICATE).',
      );
    const callbackUrl = ssoCallbackUrl(providerId, 'saml');
    await auth.api.registerSSOProvider({
      headers: await headers(),
      body: {
        providerId,
        issuer: input.issuer.trim() || entryPoint,
        domain: cleanDomains(input.domain),
        organizationId: user.organization.id,
        samlConfig: {
          entryPoint,
          cert: input.cert.trim(),
          callbackUrl,
          spMetadata: {},
          wantAssertionsSigned: true,
        },
      },
    });
    revalidatePath(PATH);
    return { ok: true, callbackUrl };
  } catch (err) {
    return fail(
      err,
      'No se pudo conectar el proveedor SAML. Revisa la dirección y el certificado.',
    );
  }
}

async function ownProvider(providerId: string) {
  const user = await admin();
  if (!(await providerBelongsTo(user.organization.id, providerId)))
    throw new Error('Ese proveedor no es de esta empresa.');
  return user;
}

/** El valor del registro TXT que hay que crear en el DNS del dominio. */
export async function requestVerificationAction(
  providerId: string,
): Promise<AccessResult<{ token: string }>> {
  try {
    await ownProvider(providerId);
    const r = (await auth.api.requestDomainVerification({
      headers: await headers(),
      body: { providerId },
    })) as { domainVerificationToken: string };
    return { ok: true, token: r.domainVerificationToken };
  } catch (err) {
    return fail(err, 'No se pudo generar el registro de verificación.');
  }
}

export async function verifyDomainAction(providerId: string): Promise<AccessResult> {
  try {
    await ownProvider(providerId);
    await auth.api.verifyDomain({ headers: await headers(), body: { providerId } });
    revalidatePath(PATH);
    return { ok: true };
  } catch (err) {
    return fail(
      err,
      'Todavía no vemos el registro en el DNS. Los cambios de DNS pueden tardar hasta una hora: vuelve a intentarlo más tarde.',
    );
  }
}

/** «Sólo con la cuenta de la empresa». Para no dejar a nadie por fuera: el dominio debe
 * estar verificado y quien lo activa debe haber entrado ya por ese proveedor. */
export async function setRequiredAction(
  providerId: string,
  required: boolean,
): Promise<AccessResult> {
  try {
    const user = await ownProvider(providerId);
    if (required && !(await viewerUsedProvider(providerId, user.email)))
      throw new Error(
        'El acceso de la empresa se exige solo después de probarlo: cierra sesión, entra con «Entrar con la cuenta de mi empresa» y vuelve aquí.',
      );
    if (!(await setRequireSso(user.organization.id, providerId, required)))
      throw new Error(
        'El dominio tiene que estar verificado antes de exigir la cuenta de la empresa.',
      );
    revalidatePath(PATH);
    return { ok: true };
  } catch (err) {
    return fail(err, 'No se pudo cambiar.');
  }
}

export async function deleteProviderAction(providerId: string): Promise<AccessResult> {
  try {
    await ownProvider(providerId);
    await auth.api.deleteSSOProvider({ headers: await headers(), body: { providerId } });
    revalidatePath(PATH);
    return { ok: true };
  } catch (err) {
    return fail(err, 'No se pudo quitar el proveedor.');
  }
}

/** Altas y bajas automáticas: el token se muestra UNA vez y se guarda con hash. */
export async function generateScimTokenAction(
  providerId: string,
): Promise<AccessResult<{ token: string }>> {
  try {
    const user = await admin();
    const id = providerId.trim().toLowerCase();
    if (!ID_RE.test(id))
      throw new Error('Ese nombre corto no sirve: usa minúsculas, números y guiones.');
    const r = (await auth.api.generateSCIMToken({
      headers: await headers(),
      body: { providerId: id, organizationId: user.organization.id },
    })) as { scimToken: string };
    revalidatePath(PATH);
    return { ok: true, token: r.scimToken };
  } catch (err) {
    return fail(err, 'No se pudo crear la conexión de altas y bajas.');
  }
}

export async function deleteScimAction(providerId: string): Promise<AccessResult> {
  try {
    await ownProvider(providerId);
    await auth.api.deleteSCIMProviderConnection({ headers: await headers(), body: { providerId } });
    revalidatePath(PATH);
    return { ok: true };
  } catch (err) {
    return fail(err, 'No se pudo quitar la conexión.');
  }
}
