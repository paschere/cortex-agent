-- 0251 — El revisor contable: lo que una persona marcó «no es problema».
--
-- El revisor (accounting/review) corre reglas deterministas sobre lo que ya
-- está en la base (saltos de consecutivo, terceros sin NIT, un NIT con varios
-- nombres, plata que entró sin factura, facturas sin vencimiento, cartera de
-- más de un año, saldos imposibles). No guarda los hallazgos: se calculan cada
-- vez, así nunca quedan viejos. Lo ÚNICO que se guarda es la decisión de una
-- persona de que un hallazgo no es un problema, para que no vuelva a salir.
--
--   finding_key   la llave estable del hallazgo (misma cosa → misma llave).
--   rule, title   lo que decía cuando se silenció, para poder listarlo y
--                 deshacerlo sin volver a calcular.
--
-- Deshacer es borrar la fila: el hallazgo vuelve en la siguiente revisión.

create table if not exists public.accounting_review_dismissals (
  id              uuid primary key default gen_random_uuid(),
  organization_id text not null references public.ba_organization(id) on delete cascade,
  finding_key     text not null check (char_length(finding_key) between 3 and 400),
  rule            text not null check (char_length(rule) between 1 and 60),
  title           text not null check (char_length(title) between 1 and 300),
  note            text check (note is null or char_length(note) <= 500),
  dismissed_by    uuid,
  created_at      timestamptz not null default now(),
  constraint accounting_review_dismissals_unique unique (organization_id, finding_key)
);

comment on table public.accounting_review_dismissals is
  'Hallazgos del revisor contable que una persona marcó «no es problema». Los hallazgos no se guardan: se calculan; aquí sólo vive lo silenciado.';

alter table public.accounting_review_dismissals enable row level security;
revoke all on table public.accounting_review_dismissals from public, anon, authenticated;
grant select, insert, update, delete on table public.accounting_review_dismissals to service_role;
