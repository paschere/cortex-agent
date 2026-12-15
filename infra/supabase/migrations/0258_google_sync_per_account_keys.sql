-- 0258 — Sincronización por cuenta de Google. PARTE 2: CAMBIAR LAS CLAVES.
--
-- REQUISITO: la 0257 aplicada Y el código de la fase 2 (Vercel + puente de
-- trabajos) ya sirviendo. Súbela en un segundo push, o en el mismo si aceptas la
-- ventana descrita abajo.
--
-- QUÉ HACE: quita la clave primaria (user_id) de gmail_sync_state, que obligaba
-- a una sola fila por persona, y la sustituye por `id`. Con eso una persona
-- puede aprender de varias cuentas, cada una con su fila (única por cuenta,
-- índice de la 0257). Y cambia la unicidad del libro de hilos de
-- (espacio, persona, hilo) a (espacio, persona, cuenta, hilo): un `threadId` de
-- Gmail sólo es único dentro de un buzón, y ahora una persona tiene varios.
--
-- QUÉ ROMPE DEL CÓDIGO VIEJO (y por cuánto): el `upsert(…, { onConflict:
-- 'user_id' })` de `startTraining` ya no tiene un índice que lo respalde y falla
-- con «no unique or exclusion constraint matching the ON CONFLICT
-- specification». Sólo se ejecuta cuando alguien ENCIENDE el aprendizaje de
-- correo (botón en Ajustes, `gmail.train_brain`, o la reconexión). El barrido
-- de cada diez minutos, las lecturas y las pausas siguen igual. La ventana va
-- desde que se aplica esta migración hasta que el despliegue nuevo de Vercel
-- queda sirviendo (minutos). Si no puede haber ni esa ventana, aplica esta
-- migración después de confirmar que el despliegue nuevo está en producción.
--
-- El libro de hilos: el código viejo busca por (user_id, thread_id) con
-- maybeSingle; con una sola cuenta por persona sigue devolviendo una fila.

-- Lo que el código viejo pudo escribir entre la 0257 y ahora, sin cuenta.
with pick as (
  select distinct on (user_id, organization_id) id, user_id, organization_id
  from public.integrations
  where provider = 'google'
  order by user_id, organization_id, is_primary desc, created_at asc
)
update public.gmail_sync_state s
  set integration_id = p.id
  from pick p
  where s.integration_id is null and s.paused = false
    and p.user_id = s.user_id and p.organization_id = s.organization_id
    and not exists (select 1 from public.gmail_sync_state o where o.integration_id = p.id);

with pick as (
  select distinct on (user_id, organization_id) id, user_id, organization_id
  from public.integrations
  where provider = 'google'
  order by user_id, organization_id, is_primary desc, created_at asc
)
update public.gmail_thread_ingests g
  set integration_id = p.id
  from pick p
  where g.integration_id is null and p.user_id = g.user_id and p.organization_id = g.organization_id;

-- Fuera la clave primaria por persona (se busca por columnas, no por nombre).
do $$
declare
  c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    where con.conrelid = 'public.gmail_sync_state'::regclass
      and con.contype = 'p'
  loop
    execute format('alter table public.gmail_sync_state drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.gmail_sync_state add primary key using index gmail_sync_state_id_uniq;

-- «Las filas de una persona» es la consulta caliente de las pantallas.
create index if not exists gmail_sync_state_user_idx on public.gmail_sync_state (user_id);

-- Libro de hilos: la cuenta entra en la clave. Los hilos sin cuenta (personas
-- sin integración de Google) se agrupan bajo un uuid nulo para que no choquen.
drop index if exists public.gmail_thread_ingests_owner_thread_idx;
create unique index if not exists gmail_thread_ingests_account_thread_idx
  on public.gmail_thread_ingests (
    organization_id,
    user_id,
    coalesce(integration_id, '00000000-0000-0000-0000-000000000000'::uuid),
    thread_id
  );
