-- Archivar un cliente: se esconde de la lista y de las búsquedas, pero no se pierde nada
-- de lo que tiene colgado (facturas, pagos, cotizaciones, oportunidades). Es reversible:
-- desarchivar deja `archived_at` en null. Borrar de verdad sólo se permite desde la
-- aplicación cuando el cliente no tiene nada colgado.

alter table public.clients
  add column if not exists archived_at timestamptz;

create index if not exists clients_archived_idx
  on public.clients (organization_id, archived_at)
  where archived_at is not null;
