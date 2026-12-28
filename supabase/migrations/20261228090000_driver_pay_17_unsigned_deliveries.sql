-- Driver Pay 17: deliveries that lost their signatures.
-- A dropped connection could complete an inspection without its signatures. The app has kept them since
-- 21 Dec 2026 and the database has refused an unsigned delivery since 26 Dec, but a delivery already saved
-- without them could never be approved for pay. Staff can now confirm one by other proof. The confirmation
-- replaces the signature check only: every other check still applies, the inspection is never changed, and
-- the proof becomes part of the evidence the pay approval is tied to. Pickups get the same guard.
create table if not exists driver_pay.unsigned_deliveries (
 id uuid primary key default gen_random_uuid(),
 org_id uuid not null, job_id uuid not null, run_id uuid not null,
 inspection_id uuid not null references public.inspections(id) on delete restrict,
 entry_no integer not null check(entry_no>0),
 action text not null check(action in ('confirmed','withdrawn')),
 proof text check(proof in ('message','paper','other')),
 reason text not null check(length(btrim(reason)) between 5 and 1000),
 request_id uuid not null unique, recorded_by uuid not null, recorded_at timestamptz not null default clock_timestamp(),
 check((action='confirmed')=(proof is not null)), unique(inspection_id,entry_no)
);
alter table driver_pay.unsigned_deliveries enable row level security;
revoke all on driver_pay.unsigned_deliveries from public,anon,authenticated,service_role;
drop trigger if exists immutable_unsigned_deliveries on driver_pay.unsigned_deliveries;
create trigger immutable_unsigned_deliveries before update or delete or truncate on driver_pay.unsigned_deliveries
for each statement execute function driver_pay.reject_agreement_mutation();

-- The proof that stands in for the signatures, or null. The newest entry decides.
create or replace function driver_pay.unsigned_delivery(p_inspection uuid) returns jsonb
language sql stable set search_path='' set timezone='UTC' as $$
 select case when n.action='confirmed' then jsonb_build_object('id',n.id,'proof',n.proof,'reason',n.reason,'confirmed_at',n.recorded_at) end
 from driver_pay.unsigned_deliveries n where n.inspection_id=p_inspection order by n.entry_no desc limit 1
$$;
revoke all on function driver_pay.unsigned_delivery(uuid) from public,anon,authenticated,service_role;

-- Each edit must match exactly once, so a function that has changed since this was written stops the
-- migration. The evidence of a signed delivery, and its fingerprint, stay exactly as they were.
do $$
declare edit record; body text; hits integer;
begin
 for edit in select * from (values
  ('driver_pay.evidence_candidate(uuid,uuid)','split_manifest jsonb;','split_manifest jsonb; confirmed jsonb;'),
  ('driver_pay.evidence_candidate(uuid,uuid)',
   'RAISE EXCEPTION ''DRIVER_PAY_DELIVERY_SIGNATURES_REQUIRED'' USING ERRCODE=''22023'';',
   'confirmed:=driver_pay.unsigned_delivery(d.id);
   IF confirmed IS NULL THEN RAISE EXCEPTION ''DRIVER_PAY_DELIVERY_SIGNATURES_REQUIRED'' USING ERRCODE=''22023''; END IF;'),
  ('driver_pay.evidence_candidate(uuid,uuid)',
   ' RETURN manifest||jsonb_build_object(''fingerprint'',driver_pay.pay_hash(manifest));',
   ' IF confirmed IS NOT NULL THEN manifest:=manifest||jsonb_build_object(''unsigned_delivery'',confirmed); END IF;
 RETURN manifest||jsonb_build_object(''fingerprint'',driver_pay.pay_hash(manifest));'),
  -- Whoever approves the pay sees what stood in for the signatures, also when the terms need their own review.
  ('public.driver_pay_standard_review(uuid,uuid,uuid[])',
   '''miles'',m->''planned_miles'',''amount'',calc,','''miles'',m->''planned_miles'',''amount'',calc,''unsigned_delivery'',m->''unsigned_delivery'','),
  ('public.driver_pay_standard_review(uuid,uuid,uuid[])','   m:=driver_pay.evidence_candidate(p_org_id,item.id);','   m:=null; m:=driver_pay.evidence_candidate(p_org_id,item.id);'),
  ('public.driver_pay_standard_review(uuid,uuid,uuid[])','''issue'',sqlerrm)','''issue'',sqlerrm,''unsigned_delivery'',m->''unsigned_delivery'')')
 ) v(fn,was,now) loop
  body:=pg_get_functiondef(edit.fn::regprocedure);
  continue when position(edit.now in body)>0;
  hits:=(length(body)-length(replace(body,edit.was,'')))/length(edit.was);
  if hits<>1 then raise exception 'Expected one match in %, found %: %',edit.fn,hits,edit.was; end if;
  execute replace(body,edit.was,edit.now);
 end loop;
end $$;

-- Confirm an unsigned delivery by other proof, or take that back (no proof given).
create or replace function public.driver_pay_record_unsigned_delivery(p_org_id uuid,p_segment_id uuid,p_proof text,p_reason text,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor record; leg record; latest driver_pay.unsigned_deliveries%rowtype; saved driver_pay.unsigned_deliveries%rowtype;
begin
 select * into actor from driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.approve');
 if actor.role is null or actor.role not in ('admin','super_admin') then raise exception 'DRIVER_PAY_STAFF_ONLY'; end if;
 perform driver_pay.require_ledger_request(p_request_id,p_reason);
 if length(trim(p_reason))<5 or p_proof not in ('message','paper','other') then raise exception 'DRIVER_PAY_UNSIGNED_INVALID'; end if;
 -- Split jobs prove each leg with its own signed documents.
 select s.job_id,s.run_id,a.driver_profile_id,d.id inspection_id,
  nullif(btrim(d.driver_signature_url),'') is not null and nullif(btrim(d.customer_signature_url),'') is not null signed into leg
 from driver_pay.job_segments s join public.jobs j on j.id=s.job_id and j.org_id=s.org_id and j.current_run_id=s.run_id
 join lateral (select x.driver_profile_id from driver_pay.segment_assignments x where x.segment_id=s.id order by x.assignment_no desc limit 1) a on true
 join public.inspections d on d.job_id=j.id and d.org_id=j.org_id and d.run_id=s.run_id and d.type='delivery' and d.archived_at is null and d.inspected_at is not null
 where s.org_id=p_org_id and s.id=p_segment_id and j.status in ('delivery_complete','pod_ready','completed') and not j.is_test and not j.is_hidden
 and not exists(select from driver_pay.job_segments o where o.job_id=s.job_id and o.run_id=s.run_id and o.id<>s.id) for update of j;
 if not found then raise exception 'DRIVER_PAY_UNSIGNED_NOT_FOUND'; end if;
 perform driver_pay.ledger_lock(p_org_id,leg.driver_profile_id);
 select * into saved from driver_pay.unsigned_deliveries where request_id=p_request_id;
 if found then
  if row(saved.inspection_id,saved.proof,saved.reason) is distinct from row(leg.inspection_id,p_proof,trim(p_reason)) then raise exception 'DRIVER_PAY_REQUEST_CONFLICT'; end if;
  return to_jsonb(saved);
 end if;
 select * into latest from driver_pay.unsigned_deliveries where inspection_id=leg.inspection_id order by entry_no desc limit 1;
 if (p_proof is not null and leg.signed) or coalesce(latest.action='confirmed',false)=(p_proof is not null) then raise exception 'DRIVER_PAY_UNSIGNED_CHANGED'; end if;
 -- Approved pay is corrected through the earning, not by removing its evidence. Recorded pay is held until reviewed again.
 if p_proof is null and exists(select from driver_pay.evidence_approvals a join driver_pay.work_records w on w.id=a.work_record_id where w.segment_id=p_segment_id and w.evidence_manifest#>>'{unsigned_delivery,id}'=latest.id::text)
  then raise exception 'DRIVER_PAY_UNSIGNED_IN_USE'; end if;
 insert into driver_pay.unsigned_deliveries(org_id,job_id,run_id,inspection_id,entry_no,action,proof,reason,request_id,recorded_by)
 values(p_org_id,leg.job_id,leg.run_id,leg.inspection_id,coalesce(latest.entry_no,0)+1,case when p_proof is null then 'withdrawn' else 'confirmed' end,p_proof,trim(p_reason),p_request_id,actor.user_id)
 returning * into saved;
 insert into driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 values(actor.user_id,actor.role,p_org_id,'unsigned_delivery',saved.id,saved.action,saved.reason,to_jsonb(saved));
 return to_jsonb(saved);
end $$;
revoke all on function public.driver_pay_record_unsigned_delivery(uuid,uuid,text,text,uuid) from public,anon,service_role;
grant execute on function public.driver_pay_record_unsigned_delivery(uuid,uuid,text,text,uuid) to authenticated;

-- A pickup sent without its signatures is refused too. The phone keeps the inspection and its signatures, and
-- shows this message to the driver above a Retry button.
create or replace function driver_pay.check_delivery_signatures() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.type in ('pickup','delivery') and new.archived_at is null and
   (new.submission_session_id is not null or (tg_op='UPDATE' and old.driver_signature_url is not null and old.customer_signature_url is not null))
   and (nullif(btrim(new.driver_signature_url),'') is null or nullif(btrim(new.customer_signature_url),'') is null)
 then raise exception 'The signatures did not reach us, so nothing was saved. Tap Retry to send them again.' using errcode='22023'; end if;
 return new;
end $$;
