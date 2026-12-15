-- 0252 — Varias cuentas de Google por persona (y compartidas con la empresa).
--
-- Hasta aquí `integrations` tenía UNA fila por (user_id, provider): conectar una
-- segunda cuenta de Google pisaba a la primera y mezclaba los permisos. Ahora
-- una persona puede tener N filas del mismo proveedor, una por cuenta (correo).
--
--   is_primary  la cuenta que usa todo lo que no pide una en concreto (el
--               aprendizaje de Gmail, Drive, las reuniones, las herramientas de
--               escritura). A lo sumo una por persona y proveedor.
--   shared      la cuenta se comparte con la empresa: las demás personas del
--               mismo espacio pueden LEER con ella (nunca escribir).
--   label       nombre corto opcional («Ventas», «Contabilidad»).
--
-- El estado de sincronización (gmail_sync_state, gdrive_sync_state…) sigue por
-- persona y apunta a la cuenta principal: no se toca aquí.
alter table public.integrations add column if not exists is_primary boolean not null default false;
alter table public.integrations add column if not exists shared boolean not null default false;
alter table public.integrations add column if not exists label text;

-- Toda conexión que ya existía era la única de su persona: pasa a ser la principal.
update public.integrations set is_primary = true where is_primary = false;

-- Fuera la restricción «una fila por (user_id, provider)». Se busca por columnas
-- y no por nombre, por si en algún entorno se creó con otro.
do $$
declare
  c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    where con.conrelid = 'public.integrations'::regclass
      and con.contype = 'u'
      and (
        select array_agg(att.attname::text order by att.attname::text)
        from pg_attribute att
        where att.attrelid = con.conrelid and att.attnum = any (con.conkey)
      ) = array['provider', 'user_id']
  loop
    execute format('alter table public.integrations drop constraint %I', c.conname);
  end loop;
end $$;

-- Una cuenta (correo) no se repite dentro de la misma persona y proveedor. Las
-- filas sin correo (conexiones viejas que aún no lo guardaron) cuentan como «''».
create unique index if not exists integrations_user_provider_account_uniq
  on public.integrations (user_id, provider, lower(coalesce(account_email, '')));

-- A lo sumo una cuenta principal por persona y proveedor.
create unique index if not exists integrations_user_provider_primary_uniq
  on public.integrations (user_id, provider)
  where is_primary;

-- Para listar «las cuentas compartidas de la empresa» sin recorrer todo.
create index if not exists integrations_org_shared_idx
  on public.integrations (organization_id, provider)
  where shared;
