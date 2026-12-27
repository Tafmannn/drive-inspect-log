-- Same projected record and access checks as the dated workspace. A stale
-- assignment or a reopened job returns no result and triggers a full refresh.
create or replace function public.driver_pay_workspace_job(p_org_id uuid,p_job_id uuid,p_run_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' set timezone='UTC' as $$
begin
 perform driver_pay.require_agreement_org(p_org_id,'driver_pay.workspace.view');
 perform driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 perform driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 perform driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 return (select driver_pay.workspace_job(j) from public.jobs j
  where j.org_id=p_org_id and j.id=p_job_id and j.current_run_id=p_run_id
  and not j.is_test and not j.is_hidden);
end $$;
revoke all on function public.driver_pay_workspace_job(uuid,uuid,uuid) from public,anon,service_role;
grant execute on function public.driver_pay_workspace_job(uuid,uuid,uuid) to authenticated;
