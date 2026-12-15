-- 0255 — Cortex contra el programa contable: el último chequeo por totales.
--
-- Una vez al día, en el repaso de la sincronización, Cortex compara por periodo
-- y tipo (ventas facturadas, compras, cartera, por pagar) lo que tiene contra lo
-- que reporta el programa contable. Se guarda sólo el ÚLTIMO resultado por
-- programa: la pantalla «Al día» y el aviso de «Hoy» lo leen sin volver a
-- calcular. Lo que el programa no entrega queda «no disponible» dentro de rows.
--
--   rows            [{kind, period, cortex, program, diff, status, tolerance, note}]
--   over_threshold  cuántas filas pasan la tolerancia
--   max_abs_diff    la mayor diferencia absoluta, en pesos

create table if not exists public.accounting_crosschecks (
  id              uuid primary key default gen_random_uuid(),
  organization_id text not null references public.ba_organization(id) on delete cascade,
  provider        text not null check (provider ~ '^[a-z][a-z0-9_-]{1,39}$'),
  run_on          date not null,
  ran_at          timestamptz not null default now(),
  rows            jsonb not null default '[]'::jsonb check (jsonb_typeof(rows) = 'array'),
  compared        integer not null default 0 check (compared >= 0),
  unavailable     integer not null default 0 check (unavailable >= 0),
  over_threshold  integer not null default 0 check (over_threshold >= 0),
  max_abs_diff    numeric(18,2) not null default 0,
  constraint accounting_crosschecks_one_per_provider unique (organization_id, provider)
);

comment on table public.accounting_crosschecks is
  'Último chequeo diario de totales Cortex vs programa contable, por programa. Se sobrescribe cada día.';

alter table public.accounting_crosschecks enable row level security;
revoke all on table public.accounting_crosschecks from public, anon, authenticated;
grant select, insert, update, delete on table public.accounting_crosschecks to service_role;
