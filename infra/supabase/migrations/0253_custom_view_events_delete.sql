-- Borrar una fila desde una pantalla con código (`cortex.tables.delete`) queda en la
-- auditoría como un evento 'delete'. Sólo se agrega el valor al check; nada más cambia.

alter table public.custom_view_events
  drop constraint if exists custom_view_events_kind_check;
alter table public.custom_view_events
  add constraint custom_view_events_kind_check
  check (kind in ('edit', 'move', 'action', 'rule', 'delete'));
