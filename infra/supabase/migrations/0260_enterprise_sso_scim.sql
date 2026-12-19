-- ===========================================================================
-- INICIO DE SESIÓN DE LA EMPRESA (SSO) Y ALTAS/BAJAS AUTOMÁTICAS (SCIM)
-- ===========================================================================
-- Las dos tablas que piden los plugins @better-auth/sso y @better-auth/scim
-- (1.6.24), con los nombres y columnas exactos de `getAuthTables` (las ba_* se
-- crean a mano: ver 0011 y 0200). Ninguna se lee desde PostgREST: sólo las usa
-- better-auth por el pool del servidor, como ba_account.
--
--   ba_sso_provider   Un proveedor de identidad de una empresa (OIDC: Microsoft
--                     Entra, Okta, Google Workspace…; o SAML), atado a un dominio
--                     de correo que la empresa prueba que es suyo con un registro
--                     DNS antes de que alguien pueda entrar por él.
--   ba_scim_provider  La conexión de altas y bajas de una empresa: el directorio
--                     (Entra, Okta) crea, cambia y quita personas. El token se
--                     guarda con hash; quitar a alguien borra su ba_member y el
--                     disparador de 0138 le quita sus accesos.

create table if not exists public.ba_sso_provider (
  id text primary key,
  issuer text not null,
  "oidcConfig" text,
  "samlConfig" text,
  "userId" text references public.ba_user(id) on delete set null,
  "providerId" text not null unique,
  "organizationId" text references public.ba_organization(id) on delete cascade,
  domain text not null,
  "domainVerified" boolean default false
);

create index if not exists ba_sso_provider_domain_idx on public.ba_sso_provider (lower(domain));
create index if not exists ba_sso_provider_org_idx on public.ba_sso_provider ("organizationId");

create table if not exists public.ba_scim_provider (
  id text primary key,
  "providerId" text not null unique,
  "scimToken" text not null unique,
  "organizationId" text references public.ba_organization(id) on delete cascade
);

create index if not exists ba_scim_provider_org_idx on public.ba_scim_provider ("organizationId");

alter table public.ba_sso_provider enable row level security;
alter table public.ba_scim_provider enable row level security;
revoke all on public.ba_sso_provider from public, anon, authenticated;
revoke all on public.ba_scim_provider from public, anon, authenticated;

comment on table public.ba_sso_provider is
  'better-auth SSO: proveedor de identidad de una empresa (OIDC o SAML) atado a un dominio verificado por DNS.';
comment on table public.ba_scim_provider is
  'better-auth SCIM: conexión de altas y bajas automáticas de una empresa. scimToken guardado con hash.';

-- «Sólo con la cuenta de la empresa»: con el dominio verificado, la empresa puede
-- exigir que quien tenga un correo de ese dominio entre por su proveedor (no con
-- contraseña ni con Google). Lo lee Cortex, no better-auth: el plugin no lo conoce
-- y lo deja en su valor por defecto al crear la fila.
alter table public.ba_sso_provider
  add column if not exists require_sso boolean not null default false;
