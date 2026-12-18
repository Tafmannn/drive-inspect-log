-- Pure preview; no financial history created by this migration.
-- NO CASCADE: later earning functions must be reversed first.
DO $$ BEGIN IF to_regclass('driver_pay.earning_events') IS NOT NULL THEN RAISE EXCEPTION 'DRIVER_PAY_EARNINGS_ROLLBACK_REQUIRED'; END IF; END $$;
DROP FUNCTION public.driver_pay_preview_agreement(uuid,uuid,jsonb);
DROP FUNCTION driver_pay.calculate_v1(jsonb,text,integer,text,text,jsonb);
DROP FUNCTION driver_pay.calc_v1_mileage(jsonb,numeric);
DROP FUNCTION driver_pay.calc_v1_component(jsonb,text,jsonb);
DROP FUNCTION driver_pay.calc_v1_round_ratio(numeric,numeric);
DROP FUNCTION driver_pay.calc_v1_line(text,numeric);
DROP FUNCTION driver_pay.calc_v1_minor(numeric,integer);
DROP FUNCTION driver_pay.calc_v1_flag(jsonb,text);
DROP FUNCTION driver_pay.calc_v1_quantity(jsonb,text);
DELETE FROM public.role_permission_templates WHERE permission_key='driver_pay.calculation.preview';
DELETE FROM public.permissions_catalog WHERE key='driver_pay.calculation.preview';
