-- Count-only snapshots. One latest observation per account, no job identifiers or evidence.
create schema if not exists operational_health;
revoke all on schema operational_health from public,anon,authenticated,service_role;
create table if not exists operational_health.last_report (
  account_id uuid primary key references auth.users(id) on delete cascade,
  org_id uuid not null,
  observed_at timestamptz not null default now(),
  uploads int not null check(uploads between 0 and 1000000),
  failed_uploads int not null check(failed_uploads between 0 and 1000000),
  submissions int not null check(submissions between 0 and 1000000),
  failed_submissions int not null check(failed_submissions between 0 and 1000000)
);
alter table operational_health.last_report enable row level security;
revoke all on operational_health.last_report from public,anon,authenticated,service_role;

create or replace function public.report_queue_health(p_account uuid,p_uploads int,p_failed_uploads int,p_submissions int,p_failed_submissions int)
returns void language plpgsql security definer set search_path='' as $$
declare org uuid;
begin
 select org_id into org from public.user_profiles
 where auth_user_id=auth.uid() and auth_user_id=p_account and account_status='active'
 and role in ('driver','admin','super_admin');
 if org is null then raise insufficient_privilege; end if;
 insert into operational_health.last_report as r(account_id,org_id,uploads,failed_uploads,submissions,failed_submissions)
 values(p_account,org,p_uploads,p_failed_uploads,p_submissions,p_failed_submissions)
 on conflict(account_id) do update set observed_at=now(),org_id=excluded.org_id,uploads=excluded.uploads,
   failed_uploads=excluded.failed_uploads,submissions=excluded.submissions,failed_submissions=excluded.failed_submissions
 where r.observed_at < now()-interval '30 seconds';
end $$;

create or replace function public.read_operational_health()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 org uuid; today date:=(now() at time zone 'Europe/London')::date;
 finance jsonb; devices jsonb; requests jsonb; missing int; connections int; capacity int;
begin
 if auth.uid() is null or public.is_super_admin() is not true then raise insufficient_privilege; end if;
 select org_id into org from public.user_profiles where auth_user_id=auth.uid() and account_status='active' and role='super_admin';
 if org is null then raise insufficient_privilege; end if;
 select jsonb_build_object('reports',count(*),'pending',sum(r.uploads),'failedUploads',sum(r.failed_uploads),
   'waiting',sum(r.submissions),'failedSyncs',sum(r.failed_submissions)) into devices
 from operational_health.last_report r join public.user_profiles u on u.auth_user_id=r.account_id and u.org_id=r.org_id
 where r.org_id=org and r.observed_at>=now()-interval '15 minutes' and u.account_status='active';

 select jsonb_build_object('readErrors',count(*) filter(where l.event='active_jobs_read_failed'),
  'errors',count(*) filter(where l.severity='error')) into requests
 from public.client_logs l join public.user_profiles u on u.auth_user_id::text=l.user_id
 where u.org_id=org and l.created_at>=now()-interval '1 hour';

 -- Missing original evidence remains visible even if a separate pay exception is approved.
 select count(*) into missing from public.jobs j
 where j.org_id=org and not j.is_test and not j.is_hidden and j.status in ('completed','pod_ready','delivery_complete')
 and coalesce(j.completed_at,j.updated_at,j.created_at)>=now()-interval '30 days'
 and exists (select from (values('pickup'),('delivery')) stage(kind)
   where not exists (select from public.inspections i
    where i.org_id=j.org_id and i.job_id=j.id and i.run_id=j.current_run_id and i.archived_at is null
    and i.type::text=stage.kind and nullif(btrim(i.driver_signature_url),'') is not null
    and nullif(btrim(i.customer_signature_url),'') is not null
    and exists(select from public.photos ph where ph.inspection_id=i.id and ph.job_id=j.id and ph.org_id=j.org_id
     and ph.run_id=j.current_run_id and ph.archived_at is null and nullif(btrim(ph.url),'') is not null)));
 select count(*) into connections from pg_catalog.pg_stat_activity where backend_type='client backend';
 capacity:=current_setting('max_connections')::int;
 if exists(select from public.app_settings where key='DRIVER_PAY_ENABLED' and value='true'::jsonb) then
  begin
   perform driver_pay.require_agreement_org(org,'driver_pay.alerts.view');
   select jsonb_build_object('repeatPayments',count(*) filter(where a->>'code'='same_day_repeat_payment'),
     'highFinance',count(*) filter(where a->>'severity'='high'),
     'unbalanced',(select count(*) from driver_pay.external_payments p
      where p.org_id=org and p.paid_on between today-29 and today
      and not exists(select from driver_pay.payment_reversals r where r.payment_id=p.id)
      and p.amount_minor<>coalesce((select sum(amount_minor) from driver_pay.payment_allocations where payment_id=p.id),0)
       +coalesce((select sum(amount_minor) from driver_pay.driver_credits where source_kind='payment' and source_id=p.id),0)))
     into finance from driver_pay.finance_alerts(org,today-29,today) a;
  exception when insufficient_privilege then finance:=null;
  end;
 end if;
 return devices||requests||jsonb_build_object('finance',finance,'missing',missing,'connections',connections,'capacity',capacity,'observed',now());
end $$;
revoke all on function public.report_queue_health(uuid,int,int,int,int),public.read_operational_health() from public,anon,authenticated,service_role;
grant execute on function public.report_queue_health(uuid,int,int,int,int),public.read_operational_health() to authenticated;
