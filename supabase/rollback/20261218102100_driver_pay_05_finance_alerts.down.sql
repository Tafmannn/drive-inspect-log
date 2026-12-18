-- Rollback for 20261218102100. Read-only alerts hold no data.
DROP FUNCTION IF EXISTS public.driver_pay_finance_alerts(uuid,date,date);
DROP FUNCTION IF EXISTS driver_pay.finance_alerts(uuid,date,date);
DELETE FROM public.role_permission_templates WHERE permission_key='driver_pay.alerts.view';
DELETE FROM public.permissions_catalog WHERE key='driver_pay.alerts.view';
