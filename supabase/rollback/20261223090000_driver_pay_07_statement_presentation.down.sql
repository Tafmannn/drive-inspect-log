-- Rollback of 20261223090000_driver_pay_07_statement_presentation.sql.
-- Issued statements are immutable history: once one carries display details,
-- dropping them would change it, so a forward fix is required instead.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='driver_pay' AND table_name='issued_statements' AND column_name='presentation')
 AND EXISTS(SELECT 1 FROM driver_pay.issued_statements WHERE presentation IS NOT NULL) THEN
  RAISE EXCEPTION 'DRIVER_PAY_STATEMENT_HISTORY_REQUIRES_FORWARD_FIX';
 END IF;
END $$;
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
  RETURN jsonb_build_object('id',r.id,'issued_at',r.issued_at,'payload',r.payload);
 END IF;
 IF driver_pay.unreversed_hold(s.id) THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_SOURCE_HELD' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.issued_statements(org_id,settlement_id,payload,request_id,issued_by)
 VALUES(p_org_id,s.id,driver_pay.statement_payload(s),p_request_id,actor.user_id) RETURNING * INTO r;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'driver_statement',r.id,'issued','Staff requested statement for download',jsonb_build_object('settlement_id',s.id,'payload_hash',driver_pay.pay_hash(r.payload)));
 RETURN jsonb_build_object('id',r.id,'issued_at',r.issued_at,'payload',r.payload);
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_list_statements(p_org_id uuid,p_settlement_id uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.statements.issue');
 RETURN QUERY SELECT jsonb_build_object('id',r.id,'issued_at',r.issued_at,'payload',r.payload) FROM driver_pay.issued_statements r WHERE r.org_id=p_org_id AND r.settlement_id=p_settlement_id ORDER BY r.issued_at DESC,r.id;
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_statement_source(p_org_id uuid,p_statement_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE s driver_pay.issued_statements%ROWTYPE;
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.statements.issue');
 SELECT * INTO s FROM driver_pay.issued_statements WHERE id=p_statement_id AND org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_STATEMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('id',s.id,'issued_at',s.issued_at,'payload',s.payload,'payload_hash',driver_pay.pay_hash(s.payload));
END $$;
DROP FUNCTION IF EXISTS driver_pay.statement_presentation(driver_pay.locked_settlements);
DROP FUNCTION IF EXISTS driver_pay.statement_line_detail(uuid,integer);
DROP FUNCTION IF EXISTS driver_pay.statement_leg_detail(uuid,uuid);
ALTER TABLE driver_pay.issued_statements DROP CONSTRAINT IF EXISTS issued_statements_presentation_check;
ALTER TABLE driver_pay.issued_statements DROP COLUMN IF EXISTS presentation;
