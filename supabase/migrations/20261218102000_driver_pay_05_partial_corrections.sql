-- Driver Pay Batch 05b — reviewed partial and replacement corrections of a
-- locked settlement line.
-- Batch 02 allowed only a full reversal of a locked source line. This adds a
-- reviewed correction to an exact corrected amount (net + VAT, integer minor
-- units as strings) with an evidence reference, review reference and reason.
-- It reuses the Batch 02 correction ledger, so balances, statements, exports,
-- reconciliation and period close treat it exactly like a full reversal:
--   delta = corrected - original;
--   a reduction lowers the unpaid balance first, any already-paid excess
--   becomes a driver credit; an increase becomes a separately locked
--   'correction' obligation (credits offset FIFO as for other locks).
-- The review fingerprint covers the settlement's current balance, so any
-- later payment, credit or correction invalidates an open review.
-- One correction per locked line (unchanged rule). Correcting to zero is the
-- existing full reversal. The original lock, lines, allocations and issued
-- statements are never rewritten. Nothing is paid or sent.

CREATE TABLE IF NOT EXISTS driver_pay.correction_details (
 correction_id uuid PRIMARY KEY, org_id uuid NOT NULL,
 correction_kind text NOT NULL CHECK(correction_kind IN ('partial','replacement')),
 original_net_minor numeric(20,0) NOT NULL, original_vat_minor numeric(20,0) NOT NULL, original_gross_minor numeric(20,0) NOT NULL,
 corrected_net_minor numeric(20,0) NOT NULL, corrected_vat_minor numeric(20,0) NOT NULL, corrected_gross_minor numeric(20,0) NOT NULL,
 evidence_reference text NOT NULL CHECK(length(btrim(evidence_reference)) BETWEEN 1 AND 500),
 review_fingerprint text NOT NULL CHECK(review_fingerprint ~ '^[a-f0-9]{64}$'),
 FOREIGN KEY(correction_id,org_id) REFERENCES driver_pay.settlement_corrections(id,org_id) ON DELETE RESTRICT,
 CHECK(original_net_minor+original_vat_minor=original_gross_minor),
 CHECK(corrected_net_minor+corrected_vat_minor=corrected_gross_minor),
 CHECK(corrected_gross_minor<>0 OR corrected_net_minor<>0),
 CHECK(ROW(corrected_net_minor,corrected_vat_minor) IS DISTINCT FROM ROW(original_net_minor,original_vat_minor))
);
ALTER TABLE driver_pay.correction_details ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON driver_pay.correction_details FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS ledger_immutable ON driver_pay.correction_details;
CREATE TRIGGER ledger_immutable BEFORE UPDATE OR DELETE ON driver_pay.correction_details FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS ledger_no_truncate ON driver_pay.correction_details;
CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON driver_pay.correction_details FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();

-- Signed exact minor units; no floats, no leading zeros, no "-0".
CREATE OR REPLACE FUNCTION driver_pay.parse_signed_minor(p_value text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF p_value IS NULL OR p_value !~ '^(0|-?[1-9][0-9]{0,14})$' THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_MINOR_AMOUNT' USING ERRCODE='22023'; END IF;
 RETURN p_value::numeric;
END $$;

CREATE OR REPLACE FUNCTION driver_pay.source_corrected_amount(p_org uuid,p_kind text,p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id
  JOIN driver_pay.correction_details d ON d.correction_id=c.id WHERE l.org_id=p_org AND l.source_kind=p_kind AND l.source_id=p_id)
$$;
CREATE OR REPLACE FUNCTION driver_pay.corrected_gross(p_org uuid,p_kind text,p_id uuid,p_original numeric) RETURNS numeric
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce((SELECT d.corrected_gross_minor FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id
  JOIN driver_pay.correction_details d ON d.correction_id=c.id WHERE l.org_id=p_org AND l.source_kind=p_kind AND l.source_id=p_id),p_original)
$$;

CREATE OR REPLACE FUNCTION driver_pay.partial_correction_candidate(p_org uuid,p_line uuid,p_net text,p_vat text) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE l driver_pay.locked_settlement_lines%ROWTYPE; s driver_pay.locked_settlements%ROWTYPE;
 net numeric; vat numeric; gross numeric; delta numeric; due numeric; reduction numeric; kind text; m jsonb;
BEGIN
 SELECT * INTO l FROM driver_pay.locked_settlement_lines WHERE id=p_line AND org_id=p_org;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_LINE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM driver_pay.locked_settlements WHERE id=l.settlement_id AND org_id=p_org;
 IF l.source_kind NOT IN ('earning','expense') OR EXISTS(SELECT 1 FROM driver_pay.settlement_corrections WHERE line_id=l.id) THEN RAISE EXCEPTION 'DRIVER_PAY_LINE_ALREADY_CORRECTED' USING ERRCODE='23505'; END IF;
 net:=driver_pay.parse_signed_minor(p_net); vat:=driver_pay.parse_signed_minor(p_vat); gross:=net+vat;
 IF net=0 AND vat=0 THEN RAISE EXCEPTION 'DRIVER_PAY_USE_FULL_REVERSAL' USING ERRCODE='22023'; END IF;
 IF net=l.net_minor AND vat=l.vat_minor THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_UNCHANGED' USING ERRCODE='22023'; END IF;
 -- VAT treatment cannot be introduced by a correction; it follows the original line.
 IF l.vat_minor=0 AND vat<>0 THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_VAT_NOT_APPLICABLE' USING ERRCODE='22023'; END IF;
 IF vat<>0 AND net<>0 AND sign(vat)<>sign(net) THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_VAT_SIGN' USING ERRCODE='22023'; END IF;
 delta:=gross-l.gross_minor;
 due:=(driver_pay.settlement_amounts(s.id)->>'due_minor')::numeric;
 reduction:=least(due,greatest(-delta,0));
 kind:=CASE WHEN (l.gross_minor>0 AND gross>0 AND gross<l.gross_minor) OR (l.gross_minor<0 AND gross<0 AND gross>l.gross_minor) THEN 'partial' ELSE 'replacement' END;
 m:=jsonb_build_object('line_id',l.id,'settlement_id',s.id,'source_kind',l.source_kind,'currency',s.currency,'currency_exponent',s.currency_exponent,
 'correction_kind',kind,
 'original',jsonb_build_object('net_minor',l.net_minor::text,'vat_minor',l.vat_minor::text,'gross_minor',l.gross_minor::text),
 'corrected',jsonb_build_object('net_minor',net::text,'vat_minor',vat::text,'gross_minor',gross::text),
 'gross_minor',delta::text,'net_minor',(net-l.net_minor)::text,'vat_minor',(vat-l.vat_minor)::text,
 'settlement_due_minor',due::text,'reduction_minor',reduction::text,'credit_minor',greatest(-delta-reduction,0)::text,'additional_payable_minor',greatest(delta,0)::text,
 'source_state',driver_pay.source_current(p_org,l.source_kind,l.source_id),
 'new_lock_credit',driver_pay.credit_preview(p_org,s.driver_profile_id,s.currency,s.currency_exponent,greatest(delta,0)));
 RETURN m||jsonb_build_object('fingerprint',driver_pay.pay_hash(m));
END $$;

CREATE OR REPLACE FUNCTION driver_pay.correction_result(c driver_pay.settlement_corrections) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT to_jsonb(c)||jsonb_build_object('gross_delta',c.gross_delta::text,'net_delta',c.net_delta::text,'vat_delta',c.vat_delta::text,'reduction_minor',c.reduction_minor::text,
 'correction_kind',coalesce(d.correction_kind,'full_reversal'),'corrected_gross_minor',d.corrected_gross_minor::text,'evidence_reference',d.evidence_reference)
 FROM (SELECT 1) one LEFT JOIN driver_pay.correction_details d ON d.correction_id=c.id
$$;

CREATE OR REPLACE FUNCTION public.driver_pay_review_partial_correction(p_org_id uuid,p_line_id uuid,p_corrected_net_minor text,p_corrected_vat_minor text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.correct');
 RETURN driver_pay.partial_correction_candidate(p_org_id,p_line_id,p_corrected_net_minor,p_corrected_vat_minor);
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_approve_partial_correction(p_org_id uuid,p_line_id uuid,p_corrected_net_minor text,p_corrected_vat_minor text,
 p_fingerprint text,p_evidence_reference text,p_review_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; l driver_pay.locked_settlement_lines%ROWTYPE; s driver_pay.locked_settlements%ROWTYPE; c driver_pay.settlement_corrections%ROWTYPE;
 d driver_pay.correction_details%ROWTYPE; additional driver_pay.locked_settlements%ROWTYPE; m jsonb;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.correct');
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 IF p_review_reference IS NULL OR length(btrim(p_review_reference)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'DRIVER_PAY_REVIEW_REFERENCE_REQUIRED' USING ERRCODE='22023'; END IF;
 IF p_evidence_reference IS NULL OR length(btrim(p_evidence_reference)) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'DRIVER_PAY_EVIDENCE_REFERENCE_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO l FROM driver_pay.locked_settlement_lines WHERE id=p_line_id AND org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_LINE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM driver_pay.locked_settlements WHERE id=l.settlement_id AND org_id=p_org_id;
 PERFORM driver_pay.ledger_lock(p_org_id,s.driver_profile_id);
 SELECT * INTO c FROM driver_pay.settlement_corrections WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  SELECT * INTO d FROM driver_pay.correction_details WHERE correction_id=c.id;
  IF NOT FOUND OR ROW(c.line_id,d.corrected_net_minor::text,d.corrected_vat_minor::text,d.evidence_reference,c.review_reference,c.reason,d.review_fingerprint)
   IS DISTINCT FROM ROW(p_line_id,p_corrected_net_minor,p_corrected_vat_minor,btrim(p_evidence_reference),btrim(p_review_reference),btrim(p_reason),p_fingerprint)
  THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN driver_pay.correction_result(c);
 END IF;
 m:=driver_pay.partial_correction_candidate(p_org_id,p_line_id,p_corrected_net_minor,p_corrected_vat_minor);
 IF m->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_CORRECTION_REVIEW_CHANGED' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.settlement_corrections(org_id,settlement_id,line_id,net_delta,vat_delta,gross_delta,reduction_minor,reason,review_reference,request_id,created_by)
 VALUES(p_org_id,s.id,l.id,(m->>'net_minor')::numeric,(m->>'vat_minor')::numeric,(m->>'gross_minor')::numeric,(m->>'reduction_minor')::numeric,
  btrim(p_reason),btrim(p_review_reference),p_request_id,actor.user_id) RETURNING * INTO c;
 INSERT INTO driver_pay.correction_details(correction_id,org_id,correction_kind,original_net_minor,original_vat_minor,original_gross_minor,
  corrected_net_minor,corrected_vat_minor,corrected_gross_minor,evidence_reference,review_fingerprint)
 VALUES(c.id,p_org_id,m->>'correction_kind',l.net_minor,l.vat_minor,l.gross_minor,(m->'corrected'->>'net_minor')::numeric,(m->'corrected'->>'vat_minor')::numeric,
  (m->'corrected'->>'gross_minor')::numeric,btrim(p_evidence_reference),p_fingerprint);
 IF (m->>'credit_minor')::numeric>0 THEN
  INSERT INTO driver_pay.driver_credits(org_id,driver_profile_id,currency,currency_exponent,source_kind,source_id,amount_minor)
  VALUES(p_org_id,s.driver_profile_id,s.currency,s.currency_exponent,'correction',c.id,(m->>'credit_minor')::numeric);
 ELSIF c.gross_delta>0 THEN
  -- An increase is a separately locked obligation, offset by available credits.
  INSERT INTO driver_pay.locked_settlements(org_id,driver_profile_id,kind,currency,currency_exponent,net_minor,vat_minor,gross_minor,snapshot,review_fingerprint,reason,request_id,approved_by)
  VALUES(p_org_id,s.driver_profile_id,'correction',s.currency,s.currency_exponent,c.net_delta,c.vat_delta,c.gross_delta,m,p_fingerprint,c.reason,gen_random_uuid(),actor.user_id) RETURNING * INTO additional;
  INSERT INTO driver_pay.locked_settlement_lines(org_id,settlement_id,source_kind,source_id,snapshot,net_minor,vat_minor,gross_minor)
  VALUES(p_org_id,additional.id,'correction',c.id,m,c.net_delta,c.vat_delta,c.gross_delta);
  PERFORM driver_pay.apply_lock_credits(additional);
 END IF;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'settlement_correction',c.id,CASE m->>'correction_kind' WHEN 'partial' THEN 'partially_corrected' ELSE 'replaced' END,c.reason,
  m||jsonb_build_object('correction',to_jsonb(c),'evidence_reference',btrim(p_evidence_reference)));
 RETURN driver_pay.correction_result(c);
END $$;

-- Detail of every correction on one locked settlement (full reversals included).
CREATE OR REPLACE FUNCTION public.driver_pay_list_correction_details(p_org_id uuid,p_settlement_id uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.settlements.view');
 RETURN QUERY SELECT driver_pay.correction_result(c)||jsonb_build_object('original_gross_minor',l.gross_minor::text)
 FROM driver_pay.settlement_corrections c JOIN driver_pay.locked_settlement_lines l ON l.id=c.line_id
 WHERE c.org_id=p_org_id AND c.settlement_id=p_settlement_id ORDER BY c.created_at,c.id;
END $$;

-- Operational contribution uses the corrected amount; a full reversal still
-- removes the source (Batch 03 behaviour). Unknown or held amounts stay
-- unknown — never zero.
CREATE OR REPLACE FUNCTION driver_pay.profitability_lines(p_org uuid,p_from date,p_to date) RETURNS SETOF jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
WITH jobs AS MATERIALIZED (
 SELECT j.id,j.current_run_id,j.driver_id,j.job_date,
 CASE WHEN j.status='aborted' THEN (SELECT b.approved_amount FROM public.job_aborts b WHERE b.org_id=j.org_id AND b.job_id=j.id AND b.run_id=j.current_run_id AND b.reopened_at IS NULL AND b.finance_status='approved')
 ELSE p.total_price END price
 FROM public.jobs j LEFT JOIN public.job_pricing p ON p.job_id=j.id AND p.org_id=j.org_id
 WHERE j.org_id=p_org AND NOT j.is_hidden AND NOT j.is_test AND j.status IN ('delivery_complete','pod_ready','completed','aborted')
 AND coalesce(j.job_date,(j.completed_at AT TIME ZONE 'Europe/London')::date) BETWEEN p_from AND p_to
), legs AS (
 SELECT j.id job_id,j.driver_id primary_driver,s.segment_no,a.driver_profile_id,s.planned_road_miles,
 count(*) OVER(PARTITION BY j.id) n,count(a.driver_profile_id) OVER(PARTITION BY j.id) known_drivers,
 count(s.planned_road_miles) OVER(PARTITION BY j.id) known_miles,sum(s.planned_road_miles) OVER(PARTITION BY j.id) total_miles,
 first_value(a.driver_profile_id) OVER(PARTITION BY j.id ORDER BY s.segment_no) first_driver
 FROM jobs j JOIN driver_pay.job_segments s ON s.org_id=p_org AND s.job_id=j.id AND s.run_id=j.current_run_id
 LEFT JOIN LATERAL(SELECT x.driver_profile_id FROM driver_pay.segment_assignments x JOIN public.driver_profiles d ON d.id=x.driver_profile_id AND d.org_id=x.org_id WHERE x.segment_id=s.id AND x.org_id=p_org ORDER BY x.assignment_no DESC LIMIT 1) a ON true
), weighted AS (
 SELECT l.*,CASE WHEN n=1 THEN 1::numeric ELSE planned_road_miles END weight,CASE WHEN n=1 THEN 1::numeric ELSE total_miles END denominator
 FROM legs l WHERE known_drivers=n AND first_driver=primary_driver AND (n=1 OR known_miles=n AND total_miles>0)
), cumulative AS (
 SELECT w.*,sum(weight) OVER(PARTITION BY job_id ORDER BY segment_no ROWS UNBOUNDED PRECEDING) cum FROM weighted w
), revenue AS (
 SELECT j.id job_id,w.driver_profile_id,
 CASE WHEN j.price>=0 AND j.price*100=trunc(j.price*100) THEN div(j.price*100*w.cum,w.denominator)-div(j.price*100*(w.cum-w.weight),w.denominator) ELSE NULL END amount,
 CASE WHEN j.price>=0 AND j.price*100=trunc(j.price*100) THEN NULL ELSE 'unknown_revenue' END issue
 FROM jobs j JOIN cumulative w ON w.job_id=j.id
 UNION ALL
 SELECT j.id,NULL,CASE WHEN j.price>=0 AND j.price*100=trunc(j.price*100) THEN trunc(j.price*100) ELSE NULL END,
 CASE WHEN j.price>=0 AND j.price*100=trunc(j.price*100) THEN 'unallocated_revenue' ELSE 'unknown_revenue' END
 FROM jobs j WHERE NOT EXISTS(SELECT 1 FROM weighted w WHERE w.job_id=j.id)
), roots AS (
 SELECT e.*,coalesce(r.approval_id,e.approval_id) root_approval,coalesce(r.source_manifest,e.source_manifest) root_manifest,coalesce(r.event_kind,e.event_kind) root_kind
 FROM driver_pay.earning_events e LEFT JOIN driver_pay.earning_events r ON r.id=e.related_earning_id AND r.org_id=e.org_id
 WHERE e.org_id=p_org
 AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id WHERE l.org_id=e.org_id AND l.source_kind='earning' AND l.source_id=e.id AND NOT EXISTS(SELECT 1 FROM driver_pay.correction_details d WHERE d.correction_id=c.id))
), targets AS (
 SELECT e.id earning_id,e.driver_profile_id,w.job_id,w.run_id,w.id work_id,driver_pay.corrected_gross(p_org,'earning',e.id,e.gross_minor) gross_minor,e.currency,e.currency_exponent
 FROM roots e JOIN driver_pay.evidence_approvals a ON a.id=e.root_approval AND a.org_id=p_org
 JOIN driver_pay.work_records w ON w.id=a.work_record_id AND w.org_id=p_org
 UNION ALL
 SELECT e.id,e.driver_profile_id,w.job_id,w.run_id,w.id,driver_pay.corrected_gross(p_org,'earning',e.id,e.gross_minor) gross_minor,e.currency,e.currency_exponent
 FROM roots e CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN e.root_kind IN ('day','retainer') THEN coalesce(e.root_manifest->'work_sources','[]') ELSE '[]' END) src
 JOIN driver_pay.work_records w ON w.id=(src->>'work_record_id')::uuid AND w.org_id=p_org
), share AS (
 SELECT t.*,row_number() OVER(PARTITION BY earning_id ORDER BY work_id) rn,count(*) OVER(PARTITION BY earning_id) n FROM targets t
), remuneration AS (
 SELECT t.job_id,t.driver_profile_id,CASE WHEN t.currency='GBP' AND t.currency_exponent=2 AND (driver_pay.earning_state(e)='payable' OR driver_pay.source_corrected_amount(p_org,'earning',e.id)) THEN div(t.gross_minor*t.rn,t.n)-div(t.gross_minor*(t.rn-1),t.n)
 WHEN t.currency='GBP' AND t.currency_exponent=2 AND driver_pay.earning_state(e)='approved_aggregate_source' THEN 0 ELSE NULL END amount,
 CASE WHEN t.currency<>'GBP' OR t.currency_exponent<>2 THEN 'non_gbp_earning_excluded'
 WHEN driver_pay.earning_state(e) NOT IN ('payable','approved_aggregate_source') AND NOT driver_pay.source_corrected_amount(p_org,'earning',e.id) THEN 'held_earning_excluded' ELSE NULL END issue
 FROM share t JOIN jobs j ON j.id=t.job_id AND j.current_run_id=t.run_id JOIN driver_pay.earning_events e ON e.id=t.earning_id AND e.org_id=p_org
), expense AS (
 SELECT j.id job_id,
 CASE WHEN e.funded_by='driver_personal' THEN a.driver_profile_id
 WHEN EXISTS(SELECT 1 FROM legs l WHERE l.job_id=j.id AND l.driver_profile_id=e.incurred_by_driver_profile_id) THEN e.incurred_by_driver_profile_id ELSE NULL END driver_profile_id,
 CASE WHEN e.currency<>'GBP' THEN NULL
 WHEN e.funded_by IN ('company_card','company_account') THEN trunc(e.amount*100)
 WHEN e.funded_by='driver_personal' AND a.currency='GBP' AND a.currency_exponent=2 AND (driver_pay.expense_eligibility(a)='payable' OR driver_pay.source_corrected_amount(p_org,'expense',a.id)) AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id WHERE l.org_id=p_org AND l.source_kind='expense' AND l.source_id=a.id AND NOT EXISTS(SELECT 1 FROM driver_pay.correction_details d WHERE d.correction_id=c.id)) THEN driver_pay.corrected_gross(p_org,'expense',a.id,a.gross_minor) ELSE NULL END amount,
 CASE WHEN e.currency<>'GBP' THEN 'non_gbp_expense_excluded'
 WHEN e.funded_by IN ('company_card','company_account') THEN CASE WHEN EXISTS(SELECT 1 FROM legs l WHERE l.job_id=j.id AND l.driver_profile_id=e.incurred_by_driver_profile_id) THEN NULL ELSE 'unallocated_company_expense' END
 WHEN e.funded_by='driver_personal' AND a.currency='GBP' AND a.currency_exponent=2 AND (driver_pay.expense_eligibility(a)='payable' OR driver_pay.source_corrected_amount(p_org,'expense',a.id)) AND NOT EXISTS(SELECT 1 FROM driver_pay.locked_settlement_lines l JOIN driver_pay.settlement_corrections c ON c.line_id=l.id WHERE l.org_id=p_org AND l.source_kind='expense' AND l.source_id=a.id AND NOT EXISTS(SELECT 1 FROM driver_pay.correction_details d WHERE d.correction_id=c.id)) THEN NULL
 ELSE 'expense_review_required' END issue
 FROM jobs j JOIN public.expenses e ON e.job_id=j.id AND e.org_id=p_org AND NOT e.is_test AND NOT e.is_hidden
 LEFT JOIN driver_pay.expense_approvals a ON a.expense_id=e.id AND a.org_id=p_org
 WHERE e.funded_by IN ('company_card','company_account','driver_personal','unknown')
), pending AS (
 SELECT j.id job_id,l.driver_profile_id,'work_review_required' issue
 FROM jobs j JOIN legs l ON l.job_id=j.id
 WHERE NOT EXISTS(SELECT 1 FROM driver_pay.work_records w JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id
 JOIN driver_pay.job_segments s ON s.id=w.segment_id AND s.segment_no=l.segment_no
 WHERE w.org_id=p_org AND w.job_id=j.id AND w.run_id=j.current_run_id AND w.driver_profile_id=l.driver_profile_id AND driver_pay.current_work_state(w)='current')
 UNION ALL
 SELECT j.id,w.driver_profile_id,'aggregate_review_required'
 FROM jobs j JOIN driver_pay.work_records w ON w.org_id=p_org AND w.job_id=j.id AND w.run_id=j.current_run_id
 JOIN driver_pay.evidence_approvals a ON a.work_record_id=w.id JOIN driver_pay.agreement_versions av ON av.id=w.agreement_version_id
 CROSS JOIN LATERAL(SELECT DISTINCT CASE WHEN r->>'kind'='retainer' THEN 'retainer' ELSE 'day' END kind FROM jsonb_array_elements(av.rules->'components') r WHERE r->>'kind' IN ('per_day','daily_guarantee','retainer')) k
 WHERE w.event='segment' AND driver_pay.current_work_state(w)='current'
 AND NOT EXISTS(SELECT 1 FROM driver_pay.earning_events e WHERE e.org_id=p_org AND e.driver_profile_id=w.driver_profile_id AND e.event_kind=k.kind AND e.source_manifest->'work_sources' @> jsonb_build_array(jsonb_build_object('work_record_id',w.id)) AND driver_pay.earning_state(e)='payable')
), facts AS (
 SELECT job_id,driver_profile_id,amount revenue,0::numeric remuneration,0::numeric expenses,issue FROM revenue
 UNION ALL SELECT job_id,driver_profile_id,0,amount,0,issue FROM remuneration
 UNION ALL SELECT job_id,driver_profile_id,0,0,amount,issue FROM expense
 UNION ALL SELECT job_id,driver_profile_id,0,0,0,issue FROM pending
), grouped AS (
 SELECT job_id,driver_profile_id,trunc(coalesce(sum(revenue),0)) revenue,trunc(coalesce(sum(remuneration),0)) remuneration,trunc(coalesce(sum(expenses),0)) expenses,
 coalesce(jsonb_agg(DISTINCT issue ORDER BY issue) FILTER(WHERE issue IS NOT NULL),'[]') issues
 FROM facts GROUP BY job_id,driver_profile_id
)
SELECT jsonb_build_object('job_id',g.job_id,'driver_profile_id',g.driver_profile_id,
 'revenue_minor',g.revenue::text,'remuneration_minor',g.remuneration::text,'expenses_minor',g.expenses::text,'contribution_minor',(g.revenue-g.remuneration-g.expenses)::text,'issues',g.issues)
FROM grouped g ORDER BY g.job_id,g.driver_profile_id NULLS LAST
$$;

REVOKE ALL ON FUNCTION driver_pay.parse_signed_minor(text),driver_pay.source_corrected_amount(uuid,text,uuid),driver_pay.corrected_gross(uuid,text,uuid,numeric),
 driver_pay.partial_correction_candidate(uuid,uuid,text,text),driver_pay.correction_result(driver_pay.settlement_corrections),driver_pay.profitability_lines(uuid,date,date),
 public.driver_pay_review_partial_correction(uuid,uuid,text,text),public.driver_pay_approve_partial_correction(uuid,uuid,text,text,text,text,text,text,uuid),
 public.driver_pay_list_correction_details(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_review_partial_correction(uuid,uuid,text,text),public.driver_pay_approve_partial_correction(uuid,uuid,text,text,text,text,text,text,uuid),
 public.driver_pay_list_correction_details(uuid,uuid) TO authenticated;
