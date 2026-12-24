-- ===========================================================================
-- «QUIERO USAR CORTEX POR WHATSAPP»: LA PERSONA LO PIDE, UN ADMINISTRADOR DECIDE
-- ===========================================================================
-- Vincular un número (`whatsapp_links`, 0068) es una autorización: los
-- mensajes de ese número corren con los permisos de esa persona. Por eso lo
-- hace sólo un administrador, y por eso NO hay un «verifica tu número» por SMS
-- (SIM-swap). Eso no cambia.
--
-- Lo que faltaba es el camino de ida: quien entra invitado no tenía cómo decir
-- «este es mi número», y el administrador tenía que pedírselo por fuera y
-- escribirlo a mano. Aquí la persona deja SU número (sólo el suyo, una fila
-- por persona) y el administrador lo ve en Personas con un botón «Vincular»
-- que hace exactamente lo de siempre. Pedir no da ningún acceso.
--
-- Tenencia: `organization_id` en la fila, `tenant()` en
-- packages/agent-tools/src/tenancy/tables.ts. RLS sin políticas (deny-all),
-- sólo service_role. Idempotente.

create table if not exists public.whatsapp_link_requests (
  organization_id text not null references public.ba_organization (id) on delete cascade,
  user_id         uuid not null references public.users (id) on delete cascade,
  -- E.164 sin el '+', igual que whatsapp_links.phone_e164.
  phone_e164      text not null check (phone_e164 ~ '^[1-9][0-9]{7,14}$'),
  requested_at    timestamptz not null default now(),
  primary key (organization_id, user_id)
);

create index if not exists whatsapp_link_requests_org_idx
  on public.whatsapp_link_requests (organization_id, requested_at desc);

comment on table public.whatsapp_link_requests is
  'Una persona pide que su número quede vinculado a Cortex. No da acceso: un administrador lo vincula (whatsapp_links) desde Personas, y al vincular la solicitud se borra.';

alter table public.whatsapp_link_requests enable row level security;
revoke all on table public.whatsapp_link_requests from public, anon, authenticated;
grant select, insert, update, delete on table public.whatsapp_link_requests to service_role;
