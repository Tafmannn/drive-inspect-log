-- Keep the periodic health snapshot count-only. Fetch references only on request.
create or replace function public.health_evidence_jobs()
returns table(job_id uuid, reference text, stages text[])
language plpgsql stable security definer set search_path='' as $$
declare org uuid;
begin
  if auth.uid() is null or public.is_super_admin() is not true then raise insufficient_privilege; end if;
  select org_id into org from public.user_profiles
    where auth_user_id=auth.uid() and account_status='active' and role='super_admin';
  if org is null then raise insufficient_privilege; end if;

  -- Same current-run and completion rules as read_operational_health().
  return query
    select j.id, coalesce(nullif(btrim(j.external_job_number),''),j.vehicle_reg,'Job')::text,
      array_agg(stage.kind order by stage.kind desc)
    from public.jobs j cross join (values('pickup'),('delivery')) stage(kind)
    where j.org_id=org and not j.is_test and not j.is_hidden
      and j.status in ('completed','pod_ready','delivery_complete')
      and coalesce(j.completed_at,j.updated_at,j.created_at)>=now()-interval '30 days'
      and not exists (
        select from public.inspections i
        where i.org_id=j.org_id and i.job_id=j.id and i.run_id=j.current_run_id
          and i.archived_at is null and i.type::text=stage.kind
          and nullif(btrim(i.driver_signature_url),'') is not null
          and nullif(btrim(i.customer_signature_url),'') is not null
          and exists(select from public.photos ph where ph.inspection_id=i.id
            and ph.job_id=j.id and ph.org_id=j.org_id and ph.run_id=j.current_run_id
            and ph.archived_at is null and nullif(btrim(ph.url),'') is not null))
    group by j.id
    order by coalesce(j.completed_at,j.updated_at,j.created_at) desc,j.id;
end $$;
revoke all on function public.health_evidence_jobs() from public,anon,authenticated,service_role;
grant execute on function public.health_evidence_jobs() to authenticated;
