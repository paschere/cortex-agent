-- ===========================================================================
-- PLUGINS POR EMPRESA
-- ===========================================================================
-- Un plugin (packages/agent-tools/src/plugins/manifest.ts) es un paquete de
-- DATOS: instrucciones, recetas con parámetros y rutinas sugeridas, hechas con
-- las herramientas de siempre. Viene del catálogo de Cortex o lo sube la
-- empresa (un .json), pasa por `reviewPlugin` y lo instala un administrador.
--
-- Se guarda el manifiesto completo y revisado en la fila, no una referencia:
-- lo que corre es exactamente lo que se aprobó, aunque el catálogo cambie
-- después. Actualizar es volver a instalar (y volver a revisar).
--
-- Instalar no programa nada ni da permisos: las recetas corren con las
-- herramientas y aprobaciones de quien las usa, y las rutinas se programan una
-- por una con `schedule.create`.
--
-- Tenencia: `organization_id` en la fila, `tenant()` en tenancy/tables.ts.
-- RLS sin políticas (deny-all), sólo service_role. Idempotente.

create table if not exists public.company_plugins (
  organization_id text not null references public.ba_organization (id) on delete cascade,
  slug            text not null check (slug ~ '^[a-z][a-z0-9_]{1,39}$'),
  manifest        jsonb not null check (jsonb_typeof(manifest) = 'object'),
  version         text not null default '1.0.0',
  source          text not null default 'catalog' check (source in ('catalog', 'upload')),
  enabled         boolean not null default true,
  installed_by    uuid references public.users (id) on delete set null,
  installed_at    timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  primary key (organization_id, slug)
);

comment on table public.company_plugins is
  'Plugins instalados por empresa: el manifiesto revisado (instrucciones, recetas, rutinas sugeridas). Datos, nunca código; no amplía permisos.';

alter table public.company_plugins enable row level security;
revoke all on table public.company_plugins from public, anon, authenticated;
grant select, insert, update, delete on table public.company_plugins to service_role;
