-- 0249 — Un registro por hecho: la cola de posibles duplicados.
--
-- La misma factura o el mismo pago llegan por varias fuentes (programa
-- contable, XML de la DIAN, hoja, extracto). La regla única de identidad
-- (packages/agent-tools/src/facts/identity.ts) responde tres cosas: es el
-- mismo, son dos, o «se parecen demasiado para ignorarlo». Hasta aquí lo
-- tercero se resolvía en silencio. Esta tabla lo deja a la vista y guarda lo
-- que una persona decidió, para que la regla no vuelva a preguntar ni a unir.
--
--   domain       'invoice'   dos facturas (por cobrar o por pagar).
--                'movement'  dos movimientos del libro de plata.
--   pair_key     «tabla:id|tabla:id», ordenado: el par es el mismo en cualquier orden.
--   left_ref /   una foto de cada lado al momento de encontrarlo: tabla, id,
--   right_ref    origen («Siigo», «Documento leído», «Bancolombia»), número,
--                tercero, NIT, valor, moneda, fecha. La pantalla se pinta con
--                esto sin volver a leer cinco tablas.
--   reason       el código de la regla (identity.ts → FactReason, o los del libro).
--   auto_merged  true  = hoy cuentan UNA vez (unidas por una regla débil);
--                        la persona confirma o las separa.
--                false = hoy cuentan las DOS; la persona dice si eran la misma.
--   status       'open' | 'same' | 'different'. Lo decidido manda sobre la regla.
--
-- Nada se borra ni se fusiona aquí: las cifras leen estas decisiones.

create table if not exists public.duplicate_reviews (
  id              uuid primary key default gen_random_uuid(),
  organization_id text not null,
  domain          text not null check (domain in ('invoice', 'movement')),
  pair_key        text not null check (char_length(pair_key) between 3 and 400),
  left_ref        jsonb not null check (jsonb_typeof(left_ref) = 'object'),
  right_ref       jsonb not null check (jsonb_typeof(right_ref) = 'object'),
  reason          text not null check (char_length(reason) between 1 and 60),
  auto_merged     boolean not null default false,
  status          text not null default 'open' check (status in ('open', 'same', 'different')),
  decided_by      uuid,
  decided_at      timestamptz,
  note            text check (note is null or char_length(note) <= 500),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint duplicate_reviews_pair_unique unique (organization_id, pair_key),
  constraint duplicate_reviews_decided check (
    (status = 'open' and decided_at is null) or (status <> 'open' and decided_at is not null)
  )
);

create index if not exists duplicate_reviews_open_idx
  on public.duplicate_reviews (organization_id, created_at desc) where status = 'open';

create index if not exists duplicate_reviews_decided_idx
  on public.duplicate_reviews (organization_id, domain) where status <> 'open';

comment on table public.duplicate_reviews is
  'Pares de registros de fuentes distintas que pueden ser el mismo hecho, y lo que una persona decidió. Las cifras (cartera, libro, por pagar) leen las decisiones; nada se borra.';

alter table public.duplicate_reviews enable row level security;
revoke all on table public.duplicate_reviews from public, anon, authenticated;
grant select, insert, update, delete on table public.duplicate_reviews to service_role;
