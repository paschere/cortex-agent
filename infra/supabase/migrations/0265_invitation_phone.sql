-- ===========================================================================
-- INVITAR POR WHATSAPP: EL CELULAR VIAJA CON LA INVITACIÓN
-- ===========================================================================
-- Quien administra invita con nombre, celular y función. La cuenta se crea con
-- un correo sintético hecho del número en un dominio que no existe
-- (`<numero>@celular.cortex.invalid`, ver apps/web/lib/team/phone-identity.ts)
-- y una contraseña temporal; la invitación la manda quien invita desde SU
-- WhatsApp, nunca el número de la empresa.
--
-- Aquí se guarda el número para que, AL ACEPTAR, quede vinculado a Cortex
-- (`whatsapp_links`). Esa vinculación la decidió un administrador al invitar
-- —que es la regla de 0068: vincular es de un administrador—; aceptar sólo la
-- cumple, y nunca pisa un número ya vinculado.
--
-- Columna nueva en una tabla que ya es `tenant()`. Idempotente.

alter table public.invitation_details
  add column if not exists phone_e164 text
    check (phone_e164 is null or phone_e164 ~ '^[1-9][0-9]{7,14}$');

comment on column public.invitation_details.phone_e164 is
  'Celular (E.164 sin +) de quien entra invitado por WhatsApp. Al aceptar se vincula en whatsapp_links si el número está libre.';
