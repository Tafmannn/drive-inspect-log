-- Batch 07: display details for the redesigned pay statement
-- (owner approved the layout and content, 23 Dec 2026).
--
-- A statement line used to say only "Driver earnings". A driver can now see the
-- job number, registration, collection/delivery towns and expense category, and
-- the statement carries the operator's business and contact details.
--
-- These are DISPLAY details, so they are not added to statement_payload():
-- that payload decides whether a statement is still current and whether a send
-- is a duplicate, and a corrected registration or a new office phone number must
-- not change either answer. They are frozen beside it at issue instead, so a
-- later edit to a job or the organisation cannot alter an issued statement.
--
-- Still excluded, as before: mileage, variance, rates, job/customer revenue,
-- customer names, street addresses, evidence paths, internal reasons, audit.
--
-- Forward-only. Rollback: supabase/rollback/20261223090000_driver_pay_07_statement_presentation.down.sql

-- NULL on a statement issued before this migration; the PDF then falls back to
-- the descriptions in its payload.
ALTER TABLE driver_pay.issued_statements ADD COLUMN IF NOT EXISTS presentation jsonb;
ALTER TABLE driver_pay.issued_statements DROP CONSTRAINT IF EXISTS issued_statements_presentation_check;
ALTER TABLE driver_pay.issued_statements ADD CONSTRAINT issued_statements_presentation_check
 CHECK(presentation IS NULL OR jsonb_typeof(presentation)='object');

-- Whitelisted job facts for one leg. Towns come from the job's own collection
-- and delivery city, so they are only shown where the leg starts or ends there;
-- a relay handover point is left out rather than guessed from free text.
CREATE OR REPLACE FUNCTION driver_pay.statement_leg_detail(p_org uuid,p_segment uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('job_ref',nullif(btrim(j.external_job_number),''),'vehicle_reg',nullif(btrim(j.vehicle_reg),''),
  'from_town',CASE WHEN z.segment_no=1 THEN nullif(btrim(j.pickup_city),'') END,
  'to_town',CASE WHEN z.segment_no=n.legs THEN nullif(btrim(j.delivery_city),'') END,
  'leg',z.segment_no,'legs',n.legs)
 FROM driver_pay.job_segments z JOIN public.jobs j ON j.id=z.job_id AND j.org_id=z.org_id
 CROSS JOIN LATERAL (SELECT max(x.segment_no) legs FROM driver_pay.job_segments x WHERE x.job_id=z.job_id AND x.run_id=z.run_id) n
 WHERE z.id=p_segment AND z.org_id=p_org
$$;

-- One settlement line. A correction or adjustment points at the job it corrects.
CREATE OR REPLACE FUNCTION driver_pay.statement_line_detail(p_line uuid,p_depth integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE l driver_pay.locked_settlement_lines%ROWTYPE; e driver_pay.earning_events%ROWTYPE; a driver_pay.expense_approvals%ROWTYPE;
 seg uuid; original uuid; kind text; hops integer:=0;
BEGIN
 SELECT * INTO l FROM driver_pay.locked_settlement_lines WHERE id=p_line;
 IF NOT FOUND THEN RETURN '{}'::jsonb; END IF;
 IF l.source_kind='earning' THEN
  SELECT * INTO e FROM driver_pay.earning_events WHERE id=l.source_id AND org_id=l.org_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind','earning'); END IF;
  kind:=e.event_kind;
  WHILE e.related_earning_id IS NOT NULL AND e.approval_id IS NULL AND hops<10 LOOP
   SELECT * INTO e FROM driver_pay.earning_events WHERE id=e.related_earning_id AND org_id=l.org_id;
   hops:=hops+1;
  END LOOP;
  SELECT v.segment_id INTO seg FROM driver_pay.evidence_approvals v WHERE v.id=e.approval_id AND v.org_id=l.org_id;
  RETURN jsonb_build_object('kind',kind)||coalesce(driver_pay.statement_leg_detail(l.org_id,seg),'{}'::jsonb);
 ELSIF l.source_kind='expense' THEN
  SELECT * INTO a FROM driver_pay.expense_approvals WHERE id=l.source_id AND org_id=l.org_id;
  RETURN jsonb_build_object('kind','expense','category',nullif(btrim(a.manifest->>'category'),''))||coalesce(driver_pay.statement_leg_detail(l.org_id,a.segment_id),'{}'::jsonb);
 ELSIF l.source_kind='correction' THEN
  SELECT c.line_id INTO original FROM driver_pay.settlement_corrections c WHERE c.id=l.source_id AND c.org_id=l.org_id;
  IF original IS NULL OR p_depth>=10 THEN RETURN jsonb_build_object('kind','correction'); END IF;
  RETURN driver_pay.statement_line_detail(original,p_depth+1)||jsonb_build_object('kind','correction');
 END IF;
 RETURN jsonb_build_object('kind',l.source_kind);
END $$;

-- 'items' is in exactly the order of statement_payload()'s 'items'.
CREATE OR REPLACE FUNCTION driver_pay.statement_presentation(s driver_pay.locked_settlements) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('version',1,
 'business',(SELECT jsonb_build_object('legal_name',nullif(btrim(o.legal_name),''),
   'address',coalesce(nullif(btrim(o.registered_address),''),nullif(btrim(o.trading_address),'')),
   -- "00000000" is a placeholder, not a Companies House number.
   'company_number',CASE WHEN btrim(o.company_number) !~ '^0*$' THEN btrim(o.company_number) END,
   'vat_number',CASE WHEN o.vat_registered THEN nullif(btrim(o.vat_number),'') END,
   'email',nullif(btrim(o.main_contact_email),''),'phone',nullif(btrim(o.main_contact_phone),''))
  FROM public.organisations o WHERE o.id=s.org_id),
 'items',coalesce((SELECT jsonb_agg(driver_pay.statement_line_detail(l.id) ORDER BY l.snapshot->>'source_date',l.id)
  FROM driver_pay.locked_settlement_lines l WHERE l.settlement_id=s.id),'[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION public.driver_pay_issue_statement(p_org_id uuid,p_settlement_id uuid,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; s driver_pay.locked_settlements%ROWTYPE; r driver_pay.issued_statements%ROWTYPE;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.statements.issue');
 IF p_request_id IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_ID_REQUIRED' USING ERRCODE='22023'; END IF;
 SELECT * INTO s FROM driver_pay.locked_settlements WHERE id=p_settlement_id AND org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.ledger_lock(p_org_id,s.driver_profile_id);
 SELECT * INTO r FROM driver_pay.issued_statements WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF r.settlement_id<>s.id THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN jsonb_build_object('id',r.id,'issued_at',r.issued_at,'payload',r.payload,'presentation',r.presentation);
 END IF;
 IF driver_pay.unreversed_hold(s.id) THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_SOURCE_HELD' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.issued_statements(org_id,settlement_id,payload,presentation,request_id,issued_by)
 VALUES(p_org_id,s.id,driver_pay.statement_payload(s),driver_pay.statement_presentation(s),p_request_id,actor.user_id) RETURNING * INTO r;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'driver_statement',r.id,'issued','Staff requested statement for download',jsonb_build_object('settlement_id',s.id,'payload_hash',driver_pay.pay_hash(r.payload)));
 RETURN jsonb_build_object('id',r.id,'issued_at',r.issued_at,'payload',r.payload,'presentation',r.presentation);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_list_statements(p_org_id uuid,p_settlement_id uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.statements.issue');
 RETURN QUERY SELECT jsonb_build_object('id',r.id,'issued_at',r.issued_at,'payload',r.payload,'presentation',r.presentation) FROM driver_pay.issued_statements r WHERE r.org_id=p_org_id AND r.settlement_id=p_settlement_id ORDER BY r.issued_at DESC,r.id;
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_statement_source(p_org_id uuid,p_statement_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE s driver_pay.issued_statements%ROWTYPE;
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.statements.issue');
 SELECT * INTO s FROM driver_pay.issued_statements WHERE id=p_statement_id AND org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_STATEMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('id',s.id,'issued_at',s.issued_at,'payload',s.payload,'presentation',s.presentation,'payload_hash',driver_pay.pay_hash(s.payload));
END $$;

REVOKE ALL ON FUNCTION driver_pay.statement_leg_detail(uuid,uuid),driver_pay.statement_line_detail(uuid,integer),driver_pay.statement_presentation(driver_pay.locked_settlements) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.driver_pay_issue_statement(uuid,uuid,uuid),public.driver_pay_list_statements(uuid,uuid),public.driver_pay_statement_source(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_issue_statement(uuid,uuid,uuid),public.driver_pay_list_statements(uuid,uuid),public.driver_pay_statement_source(uuid,uuid) TO authenticated;
