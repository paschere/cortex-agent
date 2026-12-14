-- 0250 — Pagar una factura de proveedor es UNA operación.
--
-- Hasta aquí `markPaid` (payables/store.ts) hacía dos escrituras sueltas por
-- PostgREST: marcar la factura `pagada` y, aparte, poner su fila del libro de
-- plata en `settled`. Dos problemas, los dos silenciosos:
--
--   · La primera filtraba por el estado anterior pero no miraba si de verdad
--     cambió alguna fila. Si otra persona o el barrido del banco la movían en
--     ese instante, igual se respondía «pagada» y se escribía en el libro.
--   · Si la segunda fallaba (red, tiempo agotado), la factura quedaba pagada y
--     el libro seguía esperándola: caja y proyección contaban una salida que
--     ya había pasado.
--
-- `payable_mark_paid` hace las dos en una transacción:
--
--   1. Cambia la factura SÓLO si sigue en el estado que vio quien paga
--      (`p_from`). Si no, no toca nada y devuelve { ok: false, status: <el de
--      ahora> } para que la pantalla lo diga.
--   2. En la misma transacción deja su fila del libro saldada (`settled`, el
--      día del pago, saldo 0). Las facturas que vienen de un documento
--      confirmado no se tocan: su fila la escribe la sincronización del libro
--      y la proyección les superpone lo decidido (payables/overlay.ts).
--
-- Devuelve { ok, ledger, status }: `ledger` dice si quedó saldada una fila del
-- libro aquí mismo. El código vuelve a pasar la factura por `upsertMovements`
-- después (categoría, enlace entre fuentes); eso ya es un refresco, no lo que
-- mantiene cuadrados los dos lados.
--
-- Tenencia: `p_organization_id` lo pone el cliente con alcance
-- (tenancy/tables.ts → RPC_TENANCY 'organization'); las dos escrituras filtran
-- por él. Idempotente: `create or replace`.

create or replace function public.payable_mark_paid(
  p_organization_id text,
  p_id              uuid,
  p_from            text,
  p_paid_at         date,
  p_paid_by         uuid,
  p_evidence        jsonb
)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  inv     public.payable_invoices%rowtype;
  settled integer := 0;
begin
  if p_paid_at is null then
    raise exception 'payable_mark_paid: falta la fecha del pago';
  end if;
  if p_evidence is null or jsonb_typeof(p_evidence) <> 'object' then
    raise exception 'payable_mark_paid: la evidencia tiene que ser un objeto';
  end if;

  update public.payable_invoices
     set status        = 'pagada',
         paid_at       = p_paid_at,
         paid_by       = p_paid_by,
         paid_evidence = p_evidence,
         approved_at   = coalesce(approved_at, now()),
         approved_by   = coalesce(approved_by, p_paid_by),
         updated_at    = now()
   where id = p_id
     and organization_id = p_organization_id
     and status = p_from
     and status not in ('pagada', 'rechazada')
  returning * into inv;

  if not found then
    return jsonb_build_object(
      'ok', false,
      'ledger', false,
      'status', (select status from public.payable_invoices
                  where id = p_id and organization_id = p_organization_id)
    );
  end if;

  if inv.source <> 'documento' and inv.ledger_movement_id is not null then
    update public.ledger_movements
       set status      = 'settled',
           settled_at  = p_paid_at,
           outstanding = 0,
           updated_at  = now()
     where id = inv.ledger_movement_id
       and organization_id = p_organization_id
       and kind = 'payable'
       and status <> 'settled';
    get diagnostics settled = row_count;
  end if;

  return jsonb_build_object('ok', true, 'ledger', settled > 0, 'status', 'pagada');
end $$;

revoke all on function public.payable_mark_paid(text, uuid, text, date, uuid, jsonb)
  from public, anon, authenticated;
grant execute on function public.payable_mark_paid(text, uuid, text, date, uuid, jsonb)
  to service_role;

comment on function public.payable_mark_paid(text, uuid, text, date, uuid, jsonb) is
  'Marca una factura de proveedor como pagada y salda su fila del libro en una sola transacción. No cambia nada si la factura ya no está en el estado p_from.';
