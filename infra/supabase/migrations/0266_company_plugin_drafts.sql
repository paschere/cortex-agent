-- ===========================================================================
-- BORRADORES DE PLUGINS QUE ESCRIBE CORTEX
-- ===========================================================================
-- Alguien describe el plugin que quiere («que revise los precios de la
-- competencia cada lunes») y Cortex escribe el manifiesto
-- (packages/agent-tools/src/plugins/drafts.ts, herramienta `plugins.draft`).
-- Sólo se guarda si pasa `reviewPlugin`, y se guarda como BORRADOR: no entra
-- al prompt, no se instala y no hace nada. Un administrador lo abre en
-- /plugins, lo lee, lo revisa otra vez y decide si instalarlo; al instalarlo,
-- el borrador se borra.
--
-- Tenencia: `organization_id` en la fila, `tenant()` en tenancy/tables.ts.
-- RLS sin políticas (deny-all), sólo service_role. Idempotente.

create table if not exists public.company_plugin_drafts (
  id              uuid primary key default gen_random_uuid(),
  organization_id text not null references public.ba_organization (id) on delete cascade,
  slug            text not null check (slug ~ '^[a-z][a-z0-9_]{1,39}$'),
  manifest        jsonb not null check (jsonb_typeof(manifest) = 'object'),
  request         text check (request is null or char_length(request) <= 1000),
  created_by      uuid references public.users (id) on delete set null,
  created_at      timestamptz not null default now()
);

create index if not exists company_plugin_drafts_org_idx
  on public.company_plugin_drafts (organization_id, created_at desc);

comment on table public.company_plugin_drafts is
  'Borradores de plugins escritos por Cortex a pedido de alguien. Revisados, pero sin efecto hasta que un administrador los instala en /plugins.';

alter table public.company_plugin_drafts enable row level security;
revoke all on table public.company_plugin_drafts from public, anon, authenticated;
grant select, insert, update, delete on table public.company_plugin_drafts to service_role;
