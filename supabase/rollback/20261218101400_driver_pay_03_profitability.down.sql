DROP FUNCTION IF EXISTS public.driver_pay_profitability(uuid,date,date);
DROP FUNCTION IF EXISTS driver_pay.profitability_lines(uuid,date,date);
DELETE FROM public.role_permission_templates WHERE permission_key='driver_pay.profitability.view';
DELETE FROM public.permissions_catalog WHERE key='driver_pay.profitability.view';
