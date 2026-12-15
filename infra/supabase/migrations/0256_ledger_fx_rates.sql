-- ===========================================================================
-- LAS TASAS DE CAMBIO DE CADA EMPRESA (caja en otra moneda)
-- ===========================================================================
-- La proyección de caja (packages/agent-tools/src/ledger/forecast.ts) dejaba
-- por fuera las cuentas y los movimientos en otra moneda. Ahora los convierte
-- a la moneda de la proyección (pesos) con una tasa por moneda: la TRM oficial
-- para el dólar (platform_trm_rates, 0241) o la que la empresa fije aquí.
--
-- `fx_rates`: objeto JSON { "USD": 4000, "EUR": 4400 } con pesos por unidad de
-- cada moneda. Vacío = rige la TRM oficial para el dólar y las demás monedas
-- siguen por fuera. La escribe sólo quien administra o es dueño
-- (ledger/plans.ts `saveFxRates`, que llama la acción de /finance).
--
-- Idempotente: se puede correr más de una vez.

alter table public.ledger_settings
  add column if not exists fx_rates jsonb not null default '{}'::jsonb;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'ledger_settings_fx_rates_object'
      and conrelid = 'public.ledger_settings'::regclass
  ) then
    alter table public.ledger_settings
      add constraint ledger_settings_fx_rates_object
      check (jsonb_typeof(fx_rates) = 'object');
  end if;
end $$;

comment on column public.ledger_settings.fx_rates is
  'Tasas fijadas por la empresa: { "USD": 4000 } = pesos por unidad de cada moneda. Vacío: rige la TRM oficial para el dólar. La proyección de caja convierte con ellas lo que está en otra moneda.';
