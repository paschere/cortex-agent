import 'server-only';
import { baseURL, pool } from './auth';

/**
 * ACCESO DE LA EMPRESA: lo que se lee para la pantalla de administración.
 *
 * Sólo lectura y siempre de UNA empresa (la de la sesión). Nunca devuelve secretos:
 * ni el client secret del proveedor ni el token de SCIM (que además está con hash).
 */

export interface CompanyIdentityProvider {
  providerId: string;
  kind: 'oidc' | 'saml';
  issuer: string;
  domain: string;
  domainVerified: boolean;
  requireSso: boolean;
  /** Las direcciones que hay que pegar en Microsoft, Okta o Google. */
  callbackUrl: string;
  /** Cuántas personas ya entraron por él. */
  people: number;
  /** ¿Quien mira ya entró por él? (sólo así puede exigirlo sin quedarse por fuera). */
  usedByViewer: boolean;
}

export interface CompanyDirectoryConnection {
  providerId: string;
  scimUrl: string;
}

export function authUrl(path: string): string {
  return `${baseURL.replace(/\/$/, '')}/api/auth${path}`;
}

export function ssoCallbackUrl(providerId: string, kind: 'oidc' | 'saml'): string {
  return kind === 'saml'
    ? authUrl(`/sso/saml2/sp/acs/${encodeURIComponent(providerId)}`)
    : authUrl(`/sso/callback/${encodeURIComponent(providerId)}`);
}

/** El nombre del registro DNS que prueba que el dominio es de la empresa. */
export function dnsRecordName(providerId: string, domain: string): string {
  const first = domain.split(',')[0]?.trim() ?? domain;
  return `_cortex-verificacion-${providerId}.${first}`;
}

export async function listCompanyAccess(
  organizationId: string,
  viewerEmail: string,
): Promise<{ providers: CompanyIdentityProvider[]; directories: CompanyDirectoryConnection[] }> {
  const [p, d] = await Promise.all([
    pool.query<{
      providerId: string;
      issuer: string;
      domain: string;
      domainVerified: boolean | null;
      require_sso: boolean;
      saml: boolean;
      people: string;
      mine: boolean;
    }>(
      `select s."providerId", s.issuer, s.domain, s."domainVerified", s.require_sso,
              (s."samlConfig" is not null) as saml,
              (select count(*)::text from public.ba_account a where a."providerId" = s."providerId") as people,
              exists (select 1 from public.ba_account a join public.ba_user u on u.id = a."userId"
                       where a."providerId" = s."providerId" and lower(u.email) = lower($2)) as mine
         from public.ba_sso_provider s
        where s."organizationId" = $1
        order by s."providerId"`,
      [organizationId, viewerEmail],
    ),
    pool.query<{ providerId: string }>(
      `select "providerId" from public.ba_scim_provider where "organizationId" = $1 order by "providerId"`,
      [organizationId],
    ),
  ]);
  return {
    providers: p.rows.map((r) => {
      const kind = r.saml ? 'saml' : 'oidc';
      return {
        providerId: r.providerId,
        kind,
        issuer: r.issuer,
        domain: r.domain,
        domainVerified: Boolean(r.domainVerified),
        requireSso: r.require_sso,
        callbackUrl: ssoCallbackUrl(r.providerId, kind),
        people: Number(r.people) || 0,
        usedByViewer: r.mine,
      };
    }),
    directories: d.rows.map((r) => ({ providerId: r.providerId, scimUrl: authUrl('/scim/v2') })),
  };
}

/** Marca o quita «sólo con la cuenta de la empresa». Sólo con el dominio verificado. */
export async function setRequireSso(
  organizationId: string,
  providerId: string,
  required: boolean,
): Promise<boolean> {
  const { rowCount } = await pool.query(
    `update public.ba_sso_provider set require_sso = $3
      where "organizationId" = $1 and "providerId" = $2 and ($3 = false or "domainVerified")`,
    [organizationId, providerId, required],
  );
  return (rowCount ?? 0) > 0;
}

export async function providerBelongsTo(
  organizationId: string,
  providerId: string,
): Promise<boolean> {
  const { rows } = await pool.query(
    `select 1 from public.ba_sso_provider where "organizationId" = $1 and "providerId" = $2
     union all
     select 1 from public.ba_scim_provider where "organizationId" = $1 and "providerId" = $2
     limit 1`,
    [organizationId, providerId],
  );
  return rows.length > 0;
}

/** ¿Esta persona ya entró alguna vez por este proveedor? (antes de exigirlo). */
export async function viewerUsedProvider(
  providerId: string,
  viewerEmail: string,
): Promise<boolean> {
  const { rows } = await pool.query(
    `select 1 from public.ba_account a join public.ba_user u on u.id = a."userId"
      where a."providerId" = $1 and lower(u.email) = lower($2) limit 1`,
    [providerId, viewerEmail],
  );
  return rows.length > 0;
}
