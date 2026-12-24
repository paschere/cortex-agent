-- ===========================================================================
-- LA FUNCIÓN VIAJA CON LA INVITACIÓN
-- ===========================================================================
-- 0261 guarda la función de cada persona (operaciones, comercial, soporte,
-- contable, campo, general), que decide su «Mi día» y su menú de WhatsApp. Pero
-- se escribía DESPUÉS, persona por persona, desde Personas: quien funda la
-- empresa invitaba a ocho personas y luego tenía que volver ocho veces.
--
-- Ahora se elige al invitar, se guarda aquí junto al cargo y al equipo (0199) y
-- se aplica al aceptar en `member_job_functions`, igual que ellos (una vez,
-- `applied_at`). Columna nueva en una tabla que ya es `tenant()`; nada más que
-- registrar. Idempotente.

alter table public.invitation_details
  add column if not exists job_function text
    check (job_function is null
           or job_function in ('operaciones', 'comercial', 'soporte', 'contable', 'campo', 'general'));

comment on column public.invitation_details.job_function is
  'La función con la que entra la persona (ver member_job_functions, 0261). Se aplica al aceptar.';
