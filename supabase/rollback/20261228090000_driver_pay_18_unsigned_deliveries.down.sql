-- Rollback of 20261228090000_driver_pay_18_unsigned_deliveries.sql. Pay approved on other proof would be held
-- without it, so this refuses to run once a delivery has been confirmed.
do $$ begin
 if exists(select from driver_pay.unsigned_deliveries) then raise exception 'Unsigned deliveries have been confirmed. Use a forward correction.'; end if;
end $$;
drop function public.driver_pay_record_unsigned_delivery(uuid,uuid,text,text,uuid);
-- The same edits as the migration, taken back out. The variable goes last, once nothing uses it.
do $$
declare edit record; body text;
begin
 for edit in select * from (values
  ('driver_pay.evidence_candidate(uuid,uuid)',
   'RAISE EXCEPTION ''DRIVER_PAY_DELIVERY_SIGNATURES_REQUIRED'' USING ERRCODE=''22023'';',
   'confirmed:=driver_pay.unsigned_delivery(d.id);
   IF confirmed IS NULL THEN RAISE EXCEPTION ''DRIVER_PAY_DELIVERY_SIGNATURES_REQUIRED'' USING ERRCODE=''22023''; END IF;'),
  ('driver_pay.evidence_candidate(uuid,uuid)',
   ' RETURN manifest||jsonb_build_object(''fingerprint'',driver_pay.pay_hash(manifest));',
   ' IF confirmed IS NOT NULL THEN manifest:=manifest||jsonb_build_object(''unsigned_delivery'',confirmed); END IF;
 RETURN manifest||jsonb_build_object(''fingerprint'',driver_pay.pay_hash(manifest));'),
  ('public.driver_pay_standard_review(uuid,uuid,uuid[])',
   '''miles'',m->''planned_miles'',''amount'',calc,','''miles'',m->''planned_miles'',''amount'',calc,''unsigned_delivery'',m->''unsigned_delivery'','),
  ('public.driver_pay_standard_review(uuid,uuid,uuid[])','   m:=driver_pay.evidence_candidate(p_org_id,item.id);','   m:=null; m:=driver_pay.evidence_candidate(p_org_id,item.id);'),
  ('public.driver_pay_standard_review(uuid,uuid,uuid[])','''issue'',sqlerrm)','''issue'',sqlerrm,''unsigned_delivery'',m->''unsigned_delivery'')'),
  ('driver_pay.evidence_candidate(uuid,uuid)','split_manifest jsonb;','split_manifest jsonb; confirmed jsonb;')
 ) v(fn,was,now) loop
  body:=pg_get_functiondef(edit.fn::regprocedure);
  if position(edit.now in body)=0 then raise exception 'Expected edit missing from %',edit.fn; end if;
  execute replace(body,edit.now,edit.was);
 end loop;
end $$;
drop function driver_pay.unsigned_delivery(uuid);
drop table driver_pay.unsigned_deliveries;
create or replace function driver_pay.check_delivery_signatures() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.type='delivery' and new.archived_at is null and
   (new.submission_session_id is not null or (tg_op='UPDATE' and old.driver_signature_url is not null and old.customer_signature_url is not null))
   and (nullif(btrim(new.driver_signature_url),'') is null or nullif(btrim(new.customer_signature_url),'') is null)
 then raise exception 'DRIVER_PAY_DELIVERY_SIGNATURES_REQUIRED' using errcode='22023'; end if;
 return new;
end $$;
