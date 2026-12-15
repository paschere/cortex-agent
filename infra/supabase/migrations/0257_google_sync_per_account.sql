-- 0257 — Sincronización por cuenta de Google (fase 2 de «varias cuentas por persona»). PARTE 1: EXPANDIR.
--
-- La 0252 dejó que una persona conecte N cuentas de Google, pero el estado de lo
-- que Cortex aprende en segundo plano seguía siendo POR PERSONA y seguía a la
-- principal. Aquí cada cuenta gana su propio estado:
--
--   gmail_sync_state     una fila por (persona, cuenta) en vez de por persona.
--   gmail_thread_ingests el libro de hilos archivados nombra la cuenta de la que vino.
--   gdrive_sync_state    la carpeta enlazada recuerda con QUÉ cuenta se lee.
--   integrations         `meet_import`: qué cuentas importan transcripciones de Meet.
--
-- ---------------------------------------------------------------------------
-- POR QUÉ ESTA MIGRACIÓN ES «SOLO AÑADIR» (y hay una 0258 aparte)
-- ---------------------------------------------------------------------------
-- El código que está desplegado AHORA (Vercel y el puente de trabajos) sigue
-- vivo hasta que el nuevo salga, y esta migración se aplica al subir a main.
-- Lo que hace ese código con estas tablas:
--
--   gmail_sync_state:  lee con `.eq('user_id', …).maybeSingle()`, actualiza con
--                      `.eq('user_id', …)` y ARRANCA con
--                      `upsert(…, { onConflict: 'user_id' })`, que Postgres sólo
--                      acepta si existe un índice único EXACTAMENTE sobre
--                      (user_id), sin condición.
--   gmail_thread_ingests / gdrive_sync_state: lecturas y escrituras que no se
--                      enteran de columnas nuevas.
--
-- Por eso aquí NO se toca la clave primaria `user_id`: se añaden columnas
-- anulables con valor por defecto y se rellenan. El código viejo sigue
-- funcionando entero, porque mientras la clave sea (user_id) no puede haber una
-- segunda fila por persona y sus consultas por user_id devuelven una sola.
-- El precio, dicho claro: hasta que se aplique la 0258, el estado de una
-- SEGUNDA cuenta no se puede guardar (la clave aún lo impide) y el código nuevo
-- responde con un mensaje claro en lugar de fallar mudo.
--
-- La 0258 cambia la clave y SÍ rompe el `onConflict: 'user_id'` del código viejo
-- (sólo al ENCENDER el aprendizaje: lecturas y actualizaciones siguen igual).
-- Por eso va en otro archivo: súbela cuando el código nuevo ya esté sirviendo.
--
-- ---------------------------------------------------------------------------
-- RELLENO
-- ---------------------------------------------------------------------------
-- Todo lo que existe hoy pertenece a la cuenta PRINCIPAL de su persona (la 0252
-- marcó como principal a toda conexión previa; si alguna persona tuviera varias
-- sin marca, gana la más antigua). El aprendizaje de una cuenta que NO es la
-- principal es opt-in: no hay ninguna fila hasta que su dueña lo enciende.

-- ---------------------------------------------------------------------------
-- 1. Quién importa reuniones de Meet
-- ---------------------------------------------------------------------------
-- Antes el barrido tomaba una cuenta por persona (la principal). Ahora es una
-- marca por cuenta, para que «hacer principal» no cambie de dónde se importan
-- las reuniones. Se enciende en las principales de hoy (mismo comportamiento) y
-- en la primera cuenta que conecte cada persona; en las demás es opt-in.
alter table public.integrations add column if not exists meet_import boolean not null default false;

update public.integrations
  set meet_import = true
  where provider = 'google' and is_primary and meet_import = false;

-- La primera cuenta de Google de una persona importa reuniones por defecto, sin
-- importar qué código la inserte (el desplegado hoy no conoce la columna).
create or replace function public.integrations_default_meet_import()
returns trigger
language plpgsql
as $$
begin
  if new.provider = 'google' and not new.meet_import and not exists (
    select 1 from public.integrations i
    where i.user_id = new.user_id and i.provider = 'google' and i.id <> new.id
  ) then
    new.meet_import := true;
  end if;
  return new;
end;
$$;

drop trigger if exists integrations_default_meet_import on public.integrations;
create trigger integrations_default_meet_import
  before insert on public.integrations
  for each row execute function public.integrations_default_meet_import();

-- ---------------------------------------------------------------------------
-- 2. gmail_sync_state: una fila por cuenta
-- ---------------------------------------------------------------------------
-- `id` es la clave sustituta que pasará a ser la primaria en la 0258 y la que
-- usa el repartidor del barrido como cursor (varias filas por persona hacen que
-- paginar por user_id parta o se salte las de una misma persona).
alter table public.gmail_sync_state add column if not exists id uuid not null default gen_random_uuid();
create unique index if not exists gmail_sync_state_id_uniq on public.gmail_sync_state (id);

-- La cuenta de Google de la que se aprende. ON DELETE SET NULL: desconectar una
-- cuenta no borra el estado (queda pausado y sin cuenta); lo aprendido tampoco
-- se borra. Un índice único NORMAL (no parcial, no de expresión) para que el
-- código nuevo pueda hacer `onConflict: 'integration_id'`; varias filas sin
-- cuenta conviven porque en un índice único los nulos no chocan.
alter table public.gmail_sync_state
  add column if not exists integration_id uuid references public.integrations(id) on delete set null;
create unique index if not exists gmail_sync_state_integration_uniq
  on public.gmail_sync_state (integration_id);

with pick as (
  select distinct on (user_id, organization_id) id, user_id, organization_id
  from public.integrations
  where provider = 'google'
  order by user_id, organization_id, is_primary desc, created_at asc
)
update public.gmail_sync_state s
  set integration_id = p.id
  from pick p
  where s.integration_id is null and p.user_id = s.user_id and p.organization_id = s.organization_id;

-- ---------------------------------------------------------------------------
-- 3. gmail_thread_ingests: de qué cuenta vino cada hilo archivado
-- ---------------------------------------------------------------------------
-- Es el libro del archivo MANUAL (`gmail.archive_thread`) y del histórico. Sin
-- FK a propósito: lo archivado se queda aunque la cuenta se desconecte.
alter table public.gmail_thread_ingests add column if not exists integration_id uuid;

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

-- ---------------------------------------------------------------------------
-- 4. gdrive_sync_state: con qué cuenta se lee la carpeta enlazada
-- ---------------------------------------------------------------------------
-- La clave sigue siendo la colección (una carpeta, una colección). Se añade la
-- cuenta con la que se enlazó, para que cambiar de principal no la mueva, y una
-- marca de pausa para cuando esa cuenta se desconecta (se conserva lo ya
-- sincronizado). Sin cuenta anotada = la principal de la dueña, como hasta hoy.
alter table public.gdrive_sync_state
  add column if not exists integration_id uuid references public.integrations(id) on delete set null,
  add column if not exists paused boolean not null default false;

with pick as (
  select distinct on (user_id, organization_id) id, user_id, organization_id
  from public.integrations
  where provider = 'google'
  order by user_id, organization_id, is_primary desc, created_at asc
)
update public.gdrive_sync_state d
  set integration_id = p.id
  from pick p
  where d.integration_id is null
    and d.owner_user_id is not null
    and p.user_id = d.owner_user_id
    and p.organization_id = d.organization_id;

create index if not exists gdrive_sync_state_integration_idx
  on public.gdrive_sync_state (integration_id) where integration_id is not null;
