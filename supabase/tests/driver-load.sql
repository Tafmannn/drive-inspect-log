begin;
do $$
declare
 org uuid:='aabbcc00-0000-0000-0000-000000000001';
 reg text; uid uuid; dr uuid; jid uuid; rid uuid; mail text;
begin
 if shobj_description((select oid from pg_database where datname=current_database()),'pg_database') is distinct from 'axentra-local-disposable' then raise exception 'wrong target';end if;
 insert into public.organisations(id,name) values(org,'Synthetic HTTP workload');
 for i in 1..200 loop
  uid:=('aabbcc01-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid;
  dr:=('aabbcc02-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid;
  jid:=('aabbcc03-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid;
  rid:=('aabbcc04-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid;
  reg:='AX'||lpad(i::text,3,'0')||'ZZ';
  mail:='virtual-'||i||'@example.test';
  insert into auth.users(id,email) values(uid,mail);
  insert into public.user_profiles(auth_user_id,org_id,role,account_status,email)
   values(uid,org,'driver','active',mail) on conflict(auth_user_id) do update set org_id=excluded.org_id,role='driver',account_status='active';
  insert into public.driver_profiles(id,user_id,org_id,full_name) values(dr,uid,org,'Synthetic driver '||i);
  insert into public.vehicle_mot_evidence(org_id,registration,verified_at,source,dvsa_status,mot_status,movement_decision,
   cover_until,reliance_until,reason_codes,rule_version)
  values(org,reg,now(),'DVSA','available','valid','allowed',current_date+200,now()+interval '24 hours','{}','mot-v2.test');
  insert into public.jobs(id,org_id,driver_id,current_run_id,status,job_date,vehicle_reg,vehicle_make,vehicle_model,vehicle_colour,pickup_contact_name,pickup_contact_phone,pickup_address_line1,pickup_city,pickup_postcode,delivery_contact_name,delivery_contact_phone,delivery_address_line1,delivery_city,delivery_postcode,route_distance_miles,route_eta_minutes,maps_validated)
   values(jid,org,dr,rid,'assigned',current_date,reg,'Make','Model','Grey','P','070','1 Road','Leeds','LS1 1AA','D','071','2 Road','York','YO1 1AA',100+i/2.0,65,true);
 end loop;
end $$;
commit;
