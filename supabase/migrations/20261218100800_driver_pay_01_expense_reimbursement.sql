-- Batch 01 part 5: no reimbursement unless the recorded claimant funded it
-- personally and an authorized reviewer explicitly confirms the evidence.
INSERT INTO public.permissions_catalog(key,label,category,description,is_sensitive,created_at) VALUES
 ('driver_pay.expenses.view','View reimbursement review','driver_pay','Inspect claimants, evidence and reimbursement eligibility',true,now()),
 ('driver_pay.expenses.approve','Approve driver reimbursement','driver_pay','Approve claimant-funded expenses under locked agreement policy',true,now())
 ON CONFLICT(key) DO NOTHING;
INSERT INTO public.role_permission_templates(role,permission_key,is_allowed,created_at)
SELECT r.role,k.permission_key,r.role IN ('admin','super_admin'),now() FROM (VALUES('admin'),('super_admin'),('driver')) r(role)
CROSS JOIN (VALUES('driver_pay.expenses.view'),('driver_pay.expenses.approve')) k(permission_key) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS driver_pay.expense_approvals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), org_id uuid NOT NULL, expense_id uuid NOT NULL REFERENCES public.expenses(id) ON DELETE RESTRICT,
 driver_profile_id uuid NOT NULL, agreement_version_id uuid NOT NULL, segment_id uuid NOT NULL, assignment_id uuid NOT NULL REFERENCES driver_pay.segment_assignments(id),
 expense_date date NOT NULL, currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'), currency_exponent smallint NOT NULL CHECK(currency_exponent BETWEEN 0 AND 4),
 gross_minor numeric(14,0) NOT NULL CHECK(gross_minor>0), fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 manifest jsonb NOT NULL CHECK(jsonb_typeof(manifest)='object'), review_reference text NOT NULL CHECK(length(btrim(review_reference)) BETWEEN 1 AND 500),
 reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000), approved_by uuid NOT NULL, approved_at timestamptz NOT NULL DEFAULT clock_timestamp(), request_id uuid NOT NULL,
 FOREIGN KEY(agreement_version_id,org_id,driver_profile_id) REFERENCES driver_pay.agreement_versions(id,org_id,driver_profile_id) ON DELETE RESTRICT,
 FOREIGN KEY(segment_id,org_id) REFERENCES driver_pay.job_segments(id,org_id) ON DELETE RESTRICT,
 UNIQUE(expense_id), UNIQUE(org_id,request_id), UNIQUE(id,org_id)
);
CREATE INDEX IF NOT EXISTS expense_approvals_driver_date_idx ON driver_pay.expense_approvals(org_id,driver_profile_id,expense_date);
ALTER TABLE driver_pay.expense_approvals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON driver_pay.expense_approvals FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS expense_approvals_immutable ON driver_pay.expense_approvals;
CREATE TRIGGER expense_approvals_immutable BEFORE UPDATE OR DELETE ON driver_pay.expense_approvals FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS expense_approvals_no_truncate ON driver_pay.expense_approvals;
CREATE TRIGGER expense_approvals_no_truncate BEFORE TRUNCATE ON driver_pay.expense_approvals FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();

CREATE OR REPLACE FUNCTION driver_pay.expense_candidate(p_org_id uuid,p_expense_id uuid,p_segment_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE e public.expenses%ROWTYPE; s driver_pay.job_segments%ROWTYPE; a driver_pay.segment_assignments%ROWTYPE;
 v driver_pay.agreement_versions%ROWTYPE; m jsonb; receipts jsonb; minor numeric; incurred timestamptz; c int;
BEGIN
 SELECT * INTO e FROM public.expenses x WHERE x.id=p_expense_id AND x.org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 IF e.claimant_driver_profile_id IS NULL OR e.funded_by<>'driver_personal' OR e.ownership_source NOT IN ('driver_self','admin_on_behalf','admin_attributed') OR e.run_id IS NULL OR e.is_hidden OR e.is_test OR e.amount<=0 OR NOT isfinite(e.date) OR e.date>(now() AT TIME ZONE 'Europe/London')::date THEN
  RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_NOT_ELIGIBLE' USING ERRCODE='22023';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.driver_profiles x WHERE x.id=e.claimant_driver_profile_id AND x.org_id=p_org_id) OR NOT EXISTS(SELECT 1 FROM public.jobs j WHERE j.id=e.job_id AND j.org_id=p_org_id AND NOT j.is_test) THEN
  RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_SCOPE_INVALID' USING ERRCODE='42501';
 END IF;
 SELECT * INTO s FROM driver_pay.job_segments x WHERE x.id=p_segment_id AND x.org_id=p_org_id AND x.job_id=e.job_id AND x.run_id=e.run_id;
 IF NOT FOUND OR (e.job_segment_id IS NOT NULL AND e.job_segment_id<>s.id) THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_SEGMENT_REQUIRED' USING ERRCODE='22023'; END IF;
 -- Use the claimant's historical assignment, not the job's latest driver.
 -- A date-only claim with multiple matching rate locks is ambiguous.
 incurred:=CASE WHEN e.time IS NULL THEN (e.date+1)::timestamp AT TIME ZONE 'Europe/London' ELSE (e.date+e.time) AT TIME ZONE 'Europe/London' END;
 SELECT count(DISTINCT x.agreement_version_id) INTO c FROM driver_pay.segment_assignments x
 WHERE x.org_id=p_org_id AND x.segment_id=s.id AND x.driver_profile_id=e.claimant_driver_profile_id AND x.locked_at<=incurred;
 IF c<>1 THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_AGREEMENT_REVIEW_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO a FROM driver_pay.segment_assignments x WHERE x.org_id=p_org_id AND x.segment_id=s.id AND x.driver_profile_id=e.claimant_driver_profile_id AND x.locked_at<=incurred ORDER BY x.assignment_no DESC LIMIT 1;
 SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.id=a.agreement_version_id AND x.org_id=p_org_id AND x.driver_profile_id=e.claimant_driver_profile_id;
 IF NOT FOUND OR e.currency<>v.currency OR NOT (v.rules->'expense_policy'->'allowed_categories' ? e.category) THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_POLICY_NOT_ELIGIBLE' USING ERRCODE='22023'; END IF;
 minor:=e.amount*power(10::numeric,v.currency_exponent);
 IF minor<>trunc(minor) OR minor>99999999999999 THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_CURRENCY_PRECISION' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',r.id,'hash',driver_pay.pay_hash(to_jsonb(r)),
 'identity',driver_pay.pay_hash(jsonb_build_array(r.backend,coalesce(nullif(btrim(r.backend_ref),''),r.url)))) ORDER BY r.id),'[]'::jsonb)
 INTO receipts FROM public.expense_receipts r WHERE r.expense_id=e.id AND nullif(btrim(r.url),'') IS NOT NULL;
 IF (v.rules->'expense_policy'->>'receipt_required')::boolean AND jsonb_array_length(receipts)=0 THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_RECEIPT_REQUIRED' USING ERRCODE='22023'; END IF;
 -- Identity hashes permit duplicate detection without copying receipt URLs.
 IF EXISTS(SELECT 1 FROM driver_pay.expense_approvals x CROSS JOIN LATERAL jsonb_array_elements(x.manifest->'receipts') old_r
   CROSS JOIN LATERAL jsonb_array_elements(receipts) new_r WHERE x.org_id=p_org_id AND x.expense_id<>e.id AND old_r->>'identity'=new_r->>'identity') THEN
  RAISE EXCEPTION 'DRIVER_PAY_RECEIPT_ALREADY_REIMBURSED' USING ERRCODE='23505';
 END IF;
 m:=jsonb_build_object('expense_id',e.id,'org_id',p_org_id,'job_id',e.job_id,'run_id',e.run_id,'segment_id',s.id,'assignment_id',a.id,
  'driver_profile_id',e.claimant_driver_profile_id,'agreement_version_id',v.id,'expense_date',e.date,'category',e.category,'currency',v.currency,'currency_exponent',v.currency_exponent,
  'gross_minor',trunc(minor)::text,'reported_expense_vat',e.vat_amount,'source_hash',driver_pay.pay_hash(to_jsonb(e)),'receipts',receipts);
 RETURN m||jsonb_build_object('fingerprint',driver_pay.pay_hash(m));
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_review_expense(p_org_id uuid,p_expense_id uuid,p_segment_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 RETURN driver_pay.expense_candidate(p_org_id,p_expense_id,p_segment_id);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_approve_expense(p_org_id uuid,p_expense_id uuid,p_segment_id uuid,p_fingerprint text,p_review_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; a driver_pay.expense_approvals%ROWTYPE; m jsonb; e public.expenses%ROWTYPE;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.approve');
 IF p_request_id IS NULL OR p_review_reference IS NULL OR length(btrim(p_review_reference)) NOT BETWEEN 1 AND 500 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_REVIEW_REFERENCE_AND_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO e FROM public.expenses x WHERE x.id=p_expense_id AND x.org_id=p_org_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 -- Serialize receipt reuse within the organisation and all entitlement
 -- changes for this claimant against draft generation.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':expense-approval',0));
 IF e.claimant_driver_profile_id IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':driver:'||e.claimant_driver_profile_id::text,0)); END IF;
 SELECT * INTO a FROM driver_pay.expense_approvals x WHERE x.org_id=p_org_id AND x.request_id=p_request_id;
 IF FOUND THEN
  IF ROW(a.expense_id,a.segment_id,a.fingerprint,a.review_reference,a.reason) IS DISTINCT FROM ROW(p_expense_id,p_segment_id,p_fingerprint,btrim(p_review_reference),btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(a)||jsonb_build_object('gross_minor',a.gross_minor::text);
 END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.expense_approvals x WHERE x.expense_id=e.id) THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_ALREADY_APPROVED' USING ERRCODE='23505'; END IF;
 m:=driver_pay.expense_candidate(p_org_id,p_expense_id,p_segment_id);
 IF m->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_EVIDENCE_CHANGED' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.expense_approvals(org_id,expense_id,driver_profile_id,agreement_version_id,segment_id,assignment_id,expense_date,currency,currency_exponent,gross_minor,fingerprint,manifest,review_reference,reason,approved_by,request_id,approved_at)
 VALUES(p_org_id,e.id,(m->>'driver_profile_id')::uuid,(m->>'agreement_version_id')::uuid,p_segment_id,(m->>'assignment_id')::uuid,e.date,m->>'currency',(m->>'currency_exponent')::smallint,(m->>'gross_minor')::numeric,p_fingerprint,m,btrim(p_review_reference),btrim(p_reason),actor.user_id,p_request_id,clock_timestamp()) RETURNING * INTO a;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'expense_approval',a.id,'approved',a.reason,to_jsonb(a));
 RETURN to_jsonb(a)||jsonb_build_object('gross_minor',a.gross_minor::text);
END $$;

CREATE OR REPLACE FUNCTION driver_pay.expense_eligibility(a driver_pay.expense_approvals) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE m jsonb;
BEGIN
 BEGIN m:=driver_pay.expense_candidate(a.org_id,a.expense_id,a.segment_id);
 EXCEPTION WHEN SQLSTATE '22023' OR SQLSTATE '42501' OR SQLSTATE '23505' THEN RETURN 'held:'||SQLERRM; END;
 IF m->>'fingerprint' IS DISTINCT FROM a.fingerprint THEN RETURN 'held:DRIVER_PAY_EXPENSE_EVIDENCE_CHANGED'; END IF;
 RETURN 'payable';
END $$;

-- Reimbursement is a repayment of the approved gross expense, not a new
-- VAT-bearing driver wage. Reported receipt VAT remains in the source
-- snapshot and is never added a second time or treated as recoverable VAT.
CREATE OR REPLACE FUNCTION driver_pay.draft_expense_sources(p_org_id uuid,p_driver_id uuid,p_end date) RETURNS SETOF jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('kind','expense','source_id',a.id,'source_date',a.expense_date,'service_start',a.expense_date,'approved_at',a.approved_at,
 'cycle',v.settlement_cycle,'currency',a.currency,'currency_exponent',a.currency_exponent,'net_minor',a.gross_minor::text,'vat_minor','0',
 'gross_minor',a.gross_minor::text,'eligibility',driver_pay.expense_eligibility(a),'event_kind','reimbursement')
 FROM driver_pay.expense_approvals a JOIN driver_pay.agreement_versions v ON v.id=a.agreement_version_id AND v.org_id=a.org_id
 WHERE a.org_id=p_org_id AND a.driver_profile_id=p_driver_id AND a.expense_date<p_end
$$;

CREATE OR REPLACE FUNCTION driver_pay.draft_expense_exceptions(p_org_id uuid,p_driver_id uuid,p_start date,p_end date) RETURNS SETOF jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('kind','expense','source_id',e.id,'source_date',e.date,
 'exception',CASE WHEN e.funded_by='unknown' THEN 'expense_funding_review_required' ELSE 'expense_approval_required' END)
 FROM public.expenses e WHERE e.org_id=p_org_id AND e.claimant_driver_profile_id=p_driver_id AND e.date>=p_start AND e.date<p_end
 AND NOT e.is_test AND NOT e.is_hidden AND e.funded_by IN ('unknown','driver_personal') AND NOT EXISTS(SELECT 1 FROM driver_pay.expense_approvals a WHERE a.expense_id=e.id)
$$;

CREATE OR REPLACE FUNCTION public.driver_pay_list_expense_reviews(p_org_id uuid,p_driver_profile_id uuid DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.view');
 RETURN QUERY SELECT jsonb_build_object('id',e.id,'job_id',e.job_id,'run_id',e.run_id,'driver_profile_id',e.claimant_driver_profile_id,
 'date',e.date,'category',e.category,'amount',e.amount::text,'currency',e.currency,'funded_by',e.funded_by,'ownership_source',e.ownership_source,
 'receipt_count',(SELECT count(*) FROM public.expense_receipts r WHERE r.expense_id=e.id AND nullif(btrim(r.url),'') IS NOT NULL),
 'segment_ids',coalesce((SELECT jsonb_agg(s.id ORDER BY s.segment_no) FROM driver_pay.job_segments s WHERE s.job_id=e.job_id AND s.org_id=e.org_id AND s.run_id=e.run_id
  AND EXISTS(SELECT 1 FROM driver_pay.segment_assignments a2 WHERE a2.segment_id=s.id AND a2.driver_profile_id=e.claimant_driver_profile_id)),'[]'::jsonb),
 'approval',CASE WHEN a.id IS NULL THEN NULL ELSE to_jsonb(a)||jsonb_build_object('gross_minor',a.gross_minor::text,'eligibility',driver_pay.expense_eligibility(a)) END,
 'state',CASE WHEN a.id IS NOT NULL THEN driver_pay.expense_eligibility(a) WHEN e.claimant_driver_profile_id IS NULL OR e.funded_by<>'driver_personal' THEN 'not_reimbursable' ELSE 'pending_review' END)
 FROM public.expenses e LEFT JOIN driver_pay.expense_approvals a ON a.expense_id=e.id AND a.org_id=e.org_id
 WHERE e.org_id=p_org_id AND NOT e.is_test AND NOT e.is_hidden AND (p_driver_profile_id IS NULL OR e.claimant_driver_profile_id=p_driver_profile_id)
 ORDER BY e.date DESC,e.id;
END $$;
REVOKE ALL ON FUNCTION driver_pay.expense_candidate(uuid,uuid,uuid),driver_pay.expense_eligibility(driver_pay.expense_approvals),driver_pay.draft_expense_sources(uuid,uuid,date),driver_pay.draft_expense_exceptions(uuid,uuid,date,date),
 public.driver_pay_review_expense(uuid,uuid,uuid),public.driver_pay_approve_expense(uuid,uuid,uuid,text,text,text,uuid),public.driver_pay_list_expense_reviews(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_review_expense(uuid,uuid,uuid),public.driver_pay_approve_expense(uuid,uuid,uuid,text,text,text,uuid),public.driver_pay_list_expense_reviews(uuid,uuid) TO authenticated;
