DROP FUNCTION public.driver_pay_workspace_leg_documents(uuid,uuid);
DROP FUNCTION public.driver_pay_workspace_jobs(uuid,date,date);
DROP FUNCTION public.driver_pay_workspace_cutoffs(uuid);
DROP FUNCTION public.driver_pay_workspace_drivers(uuid);
DELETE FROM public.role_permission_templates WHERE permission_key='driver_pay.workspace.view';
DELETE FROM public.permissions_catalog WHERE key='driver_pay.workspace.view';
