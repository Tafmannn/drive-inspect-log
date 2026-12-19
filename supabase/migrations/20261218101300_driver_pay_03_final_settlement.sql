-- Batch 03: separately reviewed leaver reconciliation, no automated payment,
-- employment status changes, automatic deductions or retainer prorating.
INSERT INTO public.permissions_catalog(key,label,category,description,is_sensitive,created_at)
VALUES('driver_pay.settlements.final','Review and approve final settlements','driver_pay','Approve a reconciled leaver obligation through a verified last service date',true,now()) ON CONFLICT(key) DO NOTHING;
INSERT INTO public.role_permission_templates(role,permission_key,is_allowed,created_at)
SELECT r.role,'driver_pay.settlements.final',r.role IN ('admin','super_admin'),now() FROM (VALUES('admin'),('super_admin'),('driver')) r(role) ON CONFLICT DO NOTHING;

ALTER TABLE driver_pay.locked_settlements DROP CONSTRAINT IF EXISTS locked_settlements_kind_check;
ALTER TABLE driver_pay.locked_settlements ADD CONSTRAINT locked_settlements_kind_check CHECK(kind IN ('regular','urgent_reimbursement','correction','opening_balance','final'));

CREATE TABLE IF NOT EXISTS driver_pay.final_reviews (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org_id uuid NOT NULL,driver_profile_id uuid NOT NULL,last_service_date date NOT NULL CHECK(isfinite(last_service_date)),
 settlement_id uuid,snapshot jsonb NOT NULL,fingerprint text NOT NULL,review_reference text NOT NULL,reason text NOT NULL,
 request_id uuid NOT NULL,approved_by uuid NOT NULL,approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(org_id,driver_profile_id) REFERENCES driver_pay.settlement_cutoffs(org_id,driver_profile_id) ON DELETE RESTRICT,
 FOREIGN KEY(settlement_id,org_id) REFERENCES driver_pay.locked_settlements(id,org_id) ON DELETE RESTRICT,
 UNIQUE(org_id,driver_profile_id,last_service_date),UNIQUE(org_id,request_id),UNIQUE(settlement_id)
);
ALTER TABLE driver_pay.final_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON driver_pay.final_reviews FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS final_reviews_immutable ON driver_pay.final_reviews;
CREATE TRIGGER final_reviews_immutable BEFORE UPDATE OR DELETE ON driver_pay.final_reviews FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS final_reviews_no_truncate ON driver_pay.final_reviews;
CREATE TRIGGER final_reviews_no_truncate BEFORE TRUNCATE ON driver_pay.final_reviews FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();

CREATE OR REPLACE FUNCTION driver_pay.final_candidate(p_org uuid,p_driver uuid,p_last date) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE cutoff date; items jsonb; exceptions jsonb; totals jsonb; balances jsonb; m jsonb; v jsonb; credit jsonb;
BEGIN
 SELECT starts_on INTO cutoff FROM driver_pay.settlement_cutoffs WHERE org_id=p_org AND driver_profile_id=p_driver;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.driver_profiles d WHERE d.id=p_driver AND d.org_id=p_org) THEN RAISE EXCEPTION 'DRIVER_PAY_CUTOFF_REQUIRED' USING ERRCODE='42501'; END IF;
 IF p_last IS NULL OR NOT isfinite(p_last) OR p_last<cutoff OR p_last>=(now() AT TIME ZONE 'Europe/London')::date THEN RAISE EXCEPTION 'DRIVER_PAY_FINAL_DATE_NOT_CLOSED' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.final_reviews WHERE org_id=p_org AND driver_profile_id=p_driver AND last_service_date=p_last) THEN RAISE EXCEPTION 'DRIVER_PAY_FINAL_ALREADY_REVIEWED' USING ERRCODE='23505'; END IF;
 -- Any active automatic schedule must be explicitly disabled by a super admin.
 IF coalesce((SELECT enabled FROM driver_pay.automation_settings WHERE org_id=p_org AND driver_profile_id=p_driver ORDER BY revision DESC LIMIT 1),false) THEN RAISE EXCEPTION 'DRIVER_PAY_PAUSE_AUTOMATION_BEFORE_FINAL' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM driver_pay.opening_balances WHERE org_id=p_org AND driver_profile_id=p_driver) THEN RAISE EXCEPTION 'DRIVER_PAY_VERIFIED_OPENING_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT coalesce(jsonb_agg(x ORDER BY x->>'source_date',x->>'kind',x->>'source_id'),'[]') INTO items
 FROM driver_pay.draft_sources(p_org,p_driver,p_last+1) x
 WHERE (x->>'service_start')::date>=cutoff AND x->>'eligibility'='payable';
 SELECT coalesce(jsonb_agg(x ORDER BY x->>'source_date',x->>'kind',x->>'source_id'),'[]') INTO exceptions
 FROM driver_pay.draft_sources(p_org,p_driver,p_last+1) x
 WHERE (x->>'source_date')::date>=cutoff AND x->>'eligibility'<>'approved_aggregate_source'
 AND ((x->>'service_start')::date<cutoff OR x->>'eligibility'<>'payable');
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(x ORDER BY x->>'source_id') FROM driver_pay.draft_expense_exceptions(p_org,p_driver,cutoff,p_last+1) x),'[]');
 -- Refuse unresolved work on either the operational driver or any current
 -- split leg. Jobs after the proposed exit date are also a review blocker.
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','job','source_id',j.id,'exception','unresolved_or_later_job') ORDER BY j.id)
 FROM public.jobs j WHERE j.org_id=p_org AND NOT j.is_test AND NOT j.is_hidden AND j.status NOT IN ('draft','incomplete','cancelled','failed')
 AND (j.driver_id=p_driver OR EXISTS(SELECT 1 FROM driver_pay.job_segments s JOIN LATERAL(SELECT a.driver_profile_id FROM driver_pay.segment_assignments a WHERE a.segment_id=s.id ORDER BY assignment_no DESC LIMIT 1) a ON true WHERE s.org_id=p_org AND s.job_id=j.id AND s.run_id=j.current_run_id AND a.driver_profile_id=p_driver))
 AND (j.job_date IS NULL OR j.job_date>=cutoff OR (j.completed_at AT TIME ZONE 'Europe/London')::date>=cutoff
 OR EXISTS(SELECT 1 FROM public.inspections i WHERE i.org_id=p_org AND i.job_id=j.id AND i.run_id=j.current_run_id AND i.archived_at IS NULL AND (coalesce(i.inspected_at,i.created_at) AT TIME ZONE 'Europe/London')::date>=cutoff)
 OR EXISTS(SELECT 1 FROM public.job_aborts a WHERE a.org_id=p_org AND a.job_id=j.id AND a.run_id=j.current_run_id AND a.reopened_at IS NULL AND (a.confirmed_at AT TIME ZONE 'Europe/London')::date>=cutoff)
 OR EXISTS(SELECT 1 FROM driver_pay.work_records w WHERE w.org_id=p_org AND w.job_id=j.id AND w.run_id=j.current_run_id AND w.driver_profile_id=p_driver AND w.work_date>=cutoff))
 AND (j.job_date IS NULL OR j.job_date>p_last OR j.status NOT IN ('delivery_complete','pod_ready','completed','aborted')
 OR NOT EXISTS(SELECT 1 FROM driver_pay.work_records w JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id WHERE w.org_id=p_org AND w.job_id=j.id AND w.run_id=j.current_run_id AND w.driver_profile_id=p_driver AND w.work_date BETWEEN cutoff AND p_last AND driver_pay.current_work_state(w)='current')
 OR EXISTS(SELECT 1 FROM driver_pay.job_segments s JOIN LATERAL(SELECT x.driver_profile_id FROM driver_pay.segment_assignments x WHERE x.segment_id=s.id ORDER BY assignment_no DESC LIMIT 1) a ON true WHERE s.org_id=p_org AND s.job_id=j.id AND s.run_id=j.current_run_id AND a.driver_profile_id=p_driver AND NOT EXISTS(SELECT 1 FROM driver_pay.work_records w JOIN driver_pay.evidence_approvals ea ON ea.work_record_id=w.id WHERE w.segment_id=s.id AND w.driver_profile_id=p_driver AND w.work_date BETWEEN cutoff AND p_last AND driver_pay.current_work_state(w)='current')))),'[]');
 -- No guess at partial retainer periods or missing daily guarantees.
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','aggregate','source_id',w.id,'exception','aggregate_entitlement_review_required') ORDER BY w.id,kind)
 FROM driver_pay.work_records w JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id
 JOIN driver_pay.agreement_versions av ON av.id=w.agreement_version_id
 CROSS JOIN LATERAL(SELECT DISTINCT CASE WHEN r->>'kind'='retainer' THEN 'retainer' ELSE 'day' END kind FROM jsonb_array_elements(av.rules->'components') r WHERE r->>'kind' IN ('per_day','daily_guarantee','retainer')) k
 WHERE w.org_id=p_org AND w.driver_profile_id=p_driver AND w.event='segment' AND w.work_date BETWEEN cutoff AND p_last AND driver_pay.current_work_state(w)='current'
 AND NOT EXISTS(SELECT 1 FROM driver_pay.earning_events e WHERE e.org_id=p_org AND e.driver_profile_id=p_driver AND e.event_kind=k.kind AND e.period_start>=cutoff AND e.period_end<=p_last AND e.source_manifest->'work_sources' @> jsonb_build_array(jsonb_build_object('work_record_id',w.id)) AND driver_pay.earning_state(e)='payable')),'[]');
 -- Already-approved source events or late claims beyond the exit date must
 -- be reconciled separately; do not state that a leaver is final while held.
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','earning','source_id',e.id,'exception','earning_after_exit') ORDER BY e.id)
 FROM driver_pay.earning_events e WHERE e.org_id=p_org AND e.driver_profile_id=p_driver AND e.period_end>p_last),'[]');
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','expense','source_id',e.id,'exception','expense_after_exit') ORDER BY e.id)
 FROM public.expenses e WHERE e.org_id=p_org AND e.claimant_driver_profile_id=p_driver AND e.date>p_last AND NOT e.is_hidden AND NOT e.is_test AND e.funded_by IN ('unknown','driver_personal')),'[]');
 exceptions:=exceptions||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','settlement','source_id',s.id,'exception','locked_source_hold') ORDER BY s.id)
 FROM driver_pay.locked_settlements s WHERE s.org_id=p_org AND s.driver_profile_id=p_driver AND driver_pay.unreversed_hold(s.id)),'[]');
 SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY currency,currency_exponent),'[]') INTO totals FROM
 (SELECT x->>'currency' currency,(x->>'currency_exponent')::int currency_exponent,sum((x->>'net_minor')::numeric)::text net_minor,sum((x->>'vat_minor')::numeric)::text vat_minor,sum((x->>'gross_minor')::numeric)::text gross_minor FROM jsonb_array_elements(items) x GROUP BY 1,2) t;
 SELECT coalesce(jsonb_agg(x ORDER BY x->>'currency',x->>'currency_exponent'),'[]') INTO balances FROM driver_pay.reconcile_finance(p_org,p_driver) x;
 IF jsonb_array_length(totals)=1 THEN
  v:=totals->0;credit:=driver_pay.credit_preview(p_org,p_driver,v->>'currency',(v->>'currency_exponent')::int,(v->>'gross_minor')::numeric);
 ELSE credit:=NULL; END IF;
 m:=jsonb_build_object('driver_profile_id',p_driver,'cutoff',cutoff,'last_service_date',p_last,'items',items,'exceptions',exceptions,'totals',totals,'prior_balances',balances,'credit',credit);
 RETURN m||jsonb_build_object('fingerprint',driver_pay.pay_hash(m));
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_review_final_settlement(p_org_id uuid,p_driver_profile_id uuid,p_last_service_date date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.final');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.payments.view');
 RETURN driver_pay.final_candidate(p_org_id,p_driver_profile_id,p_last_service_date);
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_approve_final_settlement(p_org_id uuid,p_driver_profile_id uuid,p_last_service_date date,p_fingerprint text,p_review_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; m jsonb; total jsonb; i jsonb; s driver_pay.locked_settlements%ROWTYPE; f driver_pay.final_reviews%ROWTYPE;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.final');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.approve');
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 IF p_review_reference IS NULL OR length(btrim(p_review_reference)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'DRIVER_PAY_REVIEW_REFERENCE_REQUIRED' USING ERRCODE='22023'; END IF;
 PERFORM driver_pay.ledger_lock(p_org_id,p_driver_profile_id);
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':final:'||p_request_id::text,0));
 SELECT * INTO f FROM driver_pay.final_reviews WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF ROW(f.driver_profile_id,f.last_service_date,f.fingerprint,f.review_reference,f.reason) IS DISTINCT FROM ROW(p_driver_profile_id,p_last_service_date,p_fingerprint,btrim(p_review_reference),btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(f);
 END IF;
 m:=driver_pay.final_candidate(p_org_id,p_driver_profile_id,p_last_service_date);
 IF m->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_FINAL_REVIEW_CHANGED' USING ERRCODE='22023'; END IF;
 IF jsonb_array_length(m->'exceptions')>0 OR jsonb_array_length(m->'totals')>1 OR EXISTS(SELECT 1 FROM jsonb_array_elements(m->'prior_balances') x WHERE (x->>'difference_minor')::numeric<>0) THEN
  RAISE EXCEPTION 'DRIVER_PAY_FINAL_REVIEW_BLOCKED' USING ERRCODE='22023'; END IF;
 -- A zero-item reconciliation records the sign-off but invents no obligation.
 IF jsonb_array_length(m->'items')>0 THEN
  total:=m->'totals'->0;
  INSERT INTO driver_pay.locked_settlements(org_id,driver_profile_id,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by)
  VALUES(p_org_id,p_driver_profile_id,'final',total->>'currency',(total->>'currency_exponent')::smallint,(total->>'net_minor')::numeric,(total->>'vat_minor')::numeric,(total->>'gross_minor')::numeric,m,p_fingerprint,btrim(p_reason),p_request_id,actor.user_id) RETURNING * INTO s;
  FOR i IN SELECT x FROM jsonb_array_elements(m->'items') x LOOP
   INSERT INTO driver_pay.locked_settlement_lines(org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor)
   VALUES(p_org_id,s.id,i->>'kind',(i->>'source_id')::uuid,i,(i->>'net_minor')::numeric,(i->>'vat_minor')::numeric,(i->>'gross_minor')::numeric);
  END LOOP;
  PERFORM driver_pay.apply_lock_credits(s);
 END IF;
 INSERT INTO driver_pay.final_reviews(org_id,driver_profile_id,last_service_date,settlement_id,snapshot,fingerprint,review_reference,reason,request_id,approved_by)
 VALUES(p_org_id,p_driver_profile_id,p_last_service_date,s.id,m,p_fingerprint,btrim(p_review_reference),btrim(p_reason),p_request_id,actor.user_id) RETURNING * INTO f;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'final_review',f.id,'approved',f.reason,to_jsonb(f));
 RETURN to_jsonb(f);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_list_final_reviews(p_org_id uuid) RETURNS SETOF jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 RETURN QUERY SELECT jsonb_build_object('id',f.id,'driver_profile_id',f.driver_profile_id,'last_service_date',f.last_service_date,'approved_at',f.approved_at,'settlement_id',f.settlement_id)
 FROM driver_pay.final_reviews f WHERE f.org_id=p_org_id ORDER BY f.approved_at DESC,f.id;
END $$;
REVOKE ALL ON FUNCTION driver_pay.final_candidate(uuid,uuid,date),public.driver_pay_review_final_settlement(uuid,uuid,date),public.driver_pay_approve_final_settlement(uuid,uuid,date,text,text,text,uuid),public.driver_pay_list_final_reviews(uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_review_final_settlement(uuid,uuid,date),public.driver_pay_approve_final_settlement(uuid,uuid,date,text,text,text,uuid),public.driver_pay_list_final_reviews(uuid) TO authenticated;
