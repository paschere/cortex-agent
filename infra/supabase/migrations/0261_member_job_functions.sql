-- 0261 — La función de cada persona: «mi día» para todos, no sólo para el dueño.
--
-- El rol de la empresa (dueño, administrador, líder, miembro) dice QUÉ PUEDE
-- hacer alguien. No dice A QUÉ SE DEDICA: un vendedor y una auxiliar contable
-- son «miembro» los dos, y necesitan mañanas distintas. Esta tabla guarda sólo
-- eso, una palabra por persona y empresa, que lee el armado de «mi día»
-- (packages/agent-tools/src/briefing/my-day.ts) y el menú de WhatsApp.
--
--   job_function  'operaciones' | 'comercial' | 'soporte' | 'contable' |
--                 'campo' | 'general'. La lista vive en JOB_FUNCTIONS
--                 (my-day.ts); este CHECK la repite a propósito.
--   set_by        quién la puso (un administrador, o la persona misma).
--
-- No da ni quita permisos. Quitarla no borra nada: la persona vuelve al
-- resumen general.

create table if not exists public.member_job_functions (
  organization_id text not null,
  user_id         uuid not null references public.users(id) on delete cascade,
  job_function    text not null check (
    job_function in ('operaciones', 'comercial', 'soporte', 'contable', 'campo', 'general')
  ),
  set_by          uuid references public.users(id) on delete set null,
  updated_at      timestamptz not null default now(),
  primary key (organization_id, user_id)
);

comment on table public.member_job_functions is
  'A qué se dedica cada persona (comercial, soporte, contable, campo, operaciones). Sólo cambia «mi día» y el menú de WhatsApp; no da permisos.';

alter table public.member_job_functions enable row level security;
revoke all on table public.member_job_functions from public, anon, authenticated;
grant select, insert, update, delete on table public.member_job_functions to service_role;
