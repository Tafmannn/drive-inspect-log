-- Private immutable server-rendered PDF bytes. Explicit verified recipient,
-- manual send only; no timer, auto-mail, bank API or recipient defaults.
INSERT INTO public.permissions_catalog(key,label,category,description,is_sensitive,created_at) VALUES
 ('driver_pay.statements.send','Send verified driver statements','driver_pay','Manually request delivery of an immutable current statement',true,now()),
 ('driver_pay.statements.recipient','Verify statement recipients','driver_pay','Verify driver mailbox ownership before manual financial delivery',true,now())
ON CONFLICT(key) DO NOTHING;
INSERT INTO public.role_permission_templates(role,permission_key,is_allowed,created_at)
SELECT r.role,k.key,r.role IN ('admin','super_admin'),now()
FROM (VALUES('admin'),('super_admin'),('driver')) r(role)
CROSS JOIN (VALUES('driver_pay.statements.send'),('driver_pay.statements.recipient')) k(key)
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS driver_pay.statement_files (
 statement_id uuid PRIMARY KEY REFERENCES driver_pay.issued_statements(id) ON DELETE RESTRICT,org_id uuid NOT NULL,
 payload_hash text NOT NULL,pdf_sha256 text NOT NULL,pdf_bytes bytea NOT NULL CHECK(octet_length(pdf_bytes) BETWEEN 100 AND 2097152),
 rendered_by uuid NOT NULL,rendered_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS driver_pay.statement_recipients (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org_id uuid NOT NULL,driver_profile_id uuid NOT NULL,
 revision integer NOT NULL CHECK(revision>0),email text,verified boolean NOT NULL,reference text NOT NULL,reason text NOT NULL,
 verified_by uuid NOT NULL,verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),request_id uuid NOT NULL,
 FOREIGN KEY(org_id,driver_profile_id) REFERENCES driver_pay.settlement_cutoffs(org_id,driver_profile_id) ON DELETE RESTRICT,
 CHECK(verified=(email IS NOT NULL)),UNIQUE(org_id,driver_profile_id,revision),UNIQUE(org_id,request_id)
);
CREATE TABLE IF NOT EXISTS driver_pay.statement_deliveries (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),org_id uuid NOT NULL,statement_id uuid NOT NULL REFERENCES driver_pay.statement_files(statement_id) ON DELETE RESTRICT,
 recipient_id uuid NOT NULL REFERENCES driver_pay.statement_recipients(id) ON DELETE RESTRICT,
 requested_by uuid NOT NULL,requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),request_id uuid NOT NULL,reason text NOT NULL,
 status text NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','sending','accepted','review_required','failed')),
 started_at timestamptz,finished_at timestamptz,provider_id text,error_code text,
 -- No automatic resend, even when outcome is ambiguous. A distinct current
 -- statement may be issued after independent provider reconciliation.
 UNIQUE(statement_id),UNIQUE(org_id,request_id)
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['statement_files','statement_recipients','statement_deliveries'] LOOP
  EXECUTE format('ALTER TABLE driver_pay.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON driver_pay.%I FROM PUBLIC,anon,authenticated,service_role',t);
  EXECUTE format('DROP TRIGGER IF EXISTS no_truncate ON driver_pay.%I',t);
  EXECUTE format('CREATE TRIGGER no_truncate BEFORE TRUNCATE ON driver_pay.%I FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation()',t);
 END LOOP;
 FOREACH t IN ARRAY ARRAY['statement_files','statement_recipients'] LOOP
  EXECUTE format('DROP TRIGGER IF EXISTS immutable ON driver_pay.%I',t);
  EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON driver_pay.%I FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation()',t);
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION driver_pay.statement_payload(s driver_pay.locked_settlements) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('settlement_id',s.id,'organisation',s.organisation_name,
 'driver_name',s.driver_name,
 'kind',s.kind,'approved_at',s.approved_at,'currency',s.currency,'currency_exponent',s.currency_exponent,'gross_minor',s.gross_minor::text,
 'net_minor',s.net_minor::text,'vat_minor',s.vat_minor::text,'summary',driver_pay.settlement_amounts(s.id),
 'period',CASE WHEN s.kind='final' THEN jsonb_build_object('starts_on',s.snapshot->>'cutoff','ends_before',((s.snapshot->>'last_service_date')::date+1)::text,'cycle','final') ELSE (SELECT jsonb_build_object('starts_on',p.starts_on,'ends_before',p.ends_before,'cycle',p.cycle) FROM driver_pay.settlement_periods p WHERE p.id=s.period_id) END,
 'items',coalesce((SELECT jsonb_agg(jsonb_build_object('description',CASE l.source_kind WHEN 'expense' THEN 'Expense reimbursement' WHEN 'opening_balance' THEN 'Verified opening balance' WHEN 'correction' THEN 'Financial correction' ELSE 'Driver earnings' END,
 'service_date',l.snapshot->>'source_date','net_minor',l.net_minor::text,'vat_minor',l.vat_minor::text,'gross_minor',l.gross_minor::text) ORDER BY l.snapshot->>'source_date',l.id) FROM driver_pay.locked_settlement_lines l WHERE l.settlement_id=s.id),'[]'::jsonb),
 'corrections',coalesce((SELECT jsonb_agg(jsonb_build_object('date',(c.created_at AT TIME ZONE 'Europe/London')::date,'gross_minor',c.gross_delta::text,'applied_minor',c.reduction_minor::text) ORDER BY c.created_at,c.id) FROM driver_pay.settlement_corrections c WHERE c.settlement_id=s.id),'[]'::jsonb),
 'payments',coalesce((SELECT jsonb_agg(jsonb_build_object('date',p.paid_on,'amount_minor',a.amount_minor::text,'reversed',EXISTS(SELECT 1 FROM driver_pay.payment_reversals r WHERE r.payment_id=p.id)) ORDER BY p.paid_on,p.id)
 FROM driver_pay.payment_allocations a JOIN driver_pay.external_payments p ON p.id=a.payment_id WHERE a.settlement_id=s.id),'[]'::jsonb))
$$;

-- The Edge function uses the user's bearer RPC first. Only the trusted server
-- can persist PDF bytes, never the browser or a driver. Recheck actor authority
-- on the service-role RPC, because the account could have been suspended.
CREATE OR REPLACE FUNCTION driver_pay.statement_actor_allowed(p_actor uuid,p_org uuid,p_permission text) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.user_profiles x WHERE x.auth_user_id=p_actor AND x.account_status='active' AND x.role IN ('admin','super_admin')
 AND (x.role='super_admin' OR x.org_id=p_org) AND public.user_has_permission(p_actor,p_permission))
$$;
CREATE OR REPLACE FUNCTION public.driver_pay_statement_source(p_org_id uuid,p_statement_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE s driver_pay.issued_statements%ROWTYPE;
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.statements.issue');
 SELECT * INTO s FROM driver_pay.issued_statements WHERE id=p_statement_id AND org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_STATEMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('id',s.id,'issued_at',s.issued_at,'payload',s.payload,'payload_hash',driver_pay.pay_hash(s.payload));
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_archive_statement_pdf(p_org_id uuid,p_statement_id uuid,p_actor uuid,p_payload_hash text,p_pdf_base64 text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s driver_pay.issued_statements%ROWTYPE; d driver_pay.statement_files%ROWTYPE; b bytea;
BEGIN
 IF NOT driver_pay.statement_actor_allowed(p_actor,p_org_id,'driver_pay.statements.issue') THEN RAISE EXCEPTION 'DRIVER_PAY_STATEMENT_ACCESS_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM driver_pay.issued_statements WHERE id=p_statement_id AND org_id=p_org_id FOR UPDATE;
 IF NOT FOUND OR driver_pay.pay_hash(s.payload) IS DISTINCT FROM p_payload_hash THEN RAISE EXCEPTION 'DRIVER_PAY_STATEMENT_NOT_FOUND_OR_CHANGED' USING ERRCODE='42501'; END IF;
 SELECT * INTO d FROM driver_pay.statement_files WHERE statement_id=s.id AND org_id=p_org_id;
 IF NOT FOUND THEN
  IF p_pdf_base64 IS NULL OR length(p_pdf_base64)>2800000 THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_STATEMENT_PDF' USING ERRCODE='22023'; END IF;
  b:=decode(p_pdf_base64,'base64');
  IF substring(b FROM 1 FOR 5)<>convert_to('%PDF-','UTF8') OR octet_length(b) NOT BETWEEN 100 AND 2097152 THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_STATEMENT_PDF' USING ERRCODE='22023'; END IF;
  INSERT INTO driver_pay.statement_files(statement_id,org_id,payload_hash,pdf_sha256,pdf_bytes,rendered_by)
  VALUES(s.id,p_org_id,p_payload_hash,encode(extensions.digest(b,'sha256'),'hex'),b,p_actor) RETURNING * INTO d;
  INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
  VALUES(p_actor,'staff',p_org_id,'driver_statement',s.id,'pdf_archived','Server rendered immutable statement',jsonb_build_object('pdf_sha256',d.pdf_sha256,'payload_hash',p_payload_hash));
 END IF;
 RETURN jsonb_build_object('id',s.id,'pdf_sha256',d.pdf_sha256,'pdf_base64',replace(encode(d.pdf_bytes,'base64'),chr(10),''),'archived_at',d.rendered_at);
END $$;

-- Verification is explicit, append-only, scoped to the driver's current
-- account mailbox. A staff member can revoke the address without sending.
CREATE OR REPLACE FUNCTION public.driver_pay_verify_statement_recipient(p_org_id uuid,p_driver_profile_id uuid,p_email text,p_verified boolean,p_reference text,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; r driver_pay.statement_recipients%ROWTYPE; previous driver_pay.statement_recipients%ROWTYPE; current_email text; email_value text:=lower(btrim(p_email));
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.statements.recipient');
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 IF p_verified IS NULL OR p_reference IS NULL OR length(btrim(p_reference)) NOT BETWEEN 1 AND 500 OR (p_verified AND (email_value IS NULL OR length(email_value)>254 OR email_value !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$')) OR (NOT p_verified AND p_email IS NOT NULL) THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_RECIPIENT_VERIFICATION' USING ERRCODE='22023'; END IF;
 PERFORM driver_pay.ledger_lock(p_org_id,p_driver_profile_id);
 SELECT * INTO r FROM driver_pay.statement_recipients WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF ROW(r.driver_profile_id,r.email,r.verified,r.reference,r.reason) IS DISTINCT FROM ROW(p_driver_profile_id,email_value,p_verified,btrim(p_reference),btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(r);
 END IF;
 SELECT lower(btrim(u.email)) INTO current_email FROM public.driver_profiles d JOIN public.user_profiles u ON u.auth_user_id=d.user_id AND u.org_id=d.org_id
 WHERE d.org_id=p_org_id AND d.id=p_driver_profile_id;
 IF NOT FOUND OR (p_verified AND current_email IS DISTINCT FROM email_value) THEN RAISE EXCEPTION 'DRIVER_PAY_RECIPIENT_DOES_NOT_MATCH_DRIVER_ACCOUNT' USING ERRCODE='22023'; END IF;
 SELECT * INTO previous FROM driver_pay.statement_recipients WHERE org_id=p_org_id AND driver_profile_id=p_driver_profile_id ORDER BY revision DESC LIMIT 1;
 INSERT INTO driver_pay.statement_recipients(org_id,driver_profile_id,revision,email,verified,reference,reason,verified_by,request_id)
 VALUES(p_org_id,p_driver_profile_id,coalesce(previous.revision,0)+1,email_value,p_verified,btrim(p_reference),btrim(p_reason),actor.user_id,p_request_id) RETURNING * INTO r;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'statement_recipient',r.id,CASE WHEN p_verified THEN 'verified' ELSE 'revoked' END,r.reason,jsonb_build_object('driver_profile_id',p_driver_profile_id,'revision',r.revision,'reference',r.reference));
 RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_statement_delivery_status(p_org_id uuid,p_settlement_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE s driver_pay.locked_settlements%ROWTYPE; r driver_pay.statement_recipients%ROWTYPE; current_email text; files jsonb;
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.statements.issue');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.statements.send');
 SELECT * INTO s FROM driver_pay.locked_settlements WHERE id=p_settlement_id AND org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_SETTLEMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM driver_pay.statement_recipients WHERE org_id=p_org_id AND driver_profile_id=s.driver_profile_id ORDER BY revision DESC LIMIT 1;
 SELECT lower(btrim(u.email)) INTO current_email FROM public.driver_profiles d JOIN public.user_profiles u ON u.auth_user_id=d.user_id AND u.org_id=d.org_id WHERE d.id=s.driver_profile_id AND d.org_id=p_org_id;
 SELECT coalesce(jsonb_agg(jsonb_build_object('statement_id',i.id,'archived',f.statement_id IS NOT NULL,'pdf_sha256',f.pdf_sha256,'status',CASE WHEN q.status='sending' AND q.started_at<now()-interval '2 minutes' THEN 'review_required' ELSE q.status END,'provider_id',q.provider_id,'error_code',q.error_code,'current',i.payload=driver_pay.statement_payload(s)) ORDER BY i.issued_at DESC,i.id),'[]') INTO files
 FROM driver_pay.issued_statements i LEFT JOIN driver_pay.statement_files f ON f.statement_id=i.id LEFT JOIN driver_pay.statement_deliveries q ON q.statement_id=i.id WHERE i.org_id=p_org_id AND i.settlement_id=s.id;
 RETURN jsonb_build_object('driver_profile_id',s.driver_profile_id,'account_email',current_email,'verified_recipient',CASE WHEN r.verified AND r.email=current_email THEN jsonb_build_object('id',r.id,'email',r.email) ELSE NULL END,'files',files);
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_request_statement_delivery(p_org_id uuid,p_statement_id uuid,p_recipient_id uuid,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; i driver_pay.issued_statements%ROWTYPE; s driver_pay.locked_settlements%ROWTYPE; r driver_pay.statement_recipients%ROWTYPE; q driver_pay.statement_deliveries%ROWTYPE;
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.statements.send');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.statements.issue');
 PERFORM driver_pay.require_ledger_request(p_request_id,p_reason);
 SELECT * INTO i FROM driver_pay.issued_statements WHERE id=p_statement_id AND org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_STATEMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM driver_pay.locked_settlements WHERE id=i.settlement_id AND org_id=p_org_id;
 PERFORM driver_pay.ledger_lock(p_org_id,s.driver_profile_id);
 SELECT * INTO q FROM driver_pay.statement_deliveries WHERE org_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF ROW(q.statement_id,q.recipient_id,q.reason,q.requested_by) IS DISTINCT FROM ROW(p_statement_id,p_recipient_id,btrim(p_reason),actor.user_id) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(q);
 END IF;
 IF driver_pay.unreversed_hold(s.id) OR i.payload IS DISTINCT FROM driver_pay.statement_payload(s) THEN RAISE EXCEPTION 'DRIVER_PAY_STATEMENT_NOT_CURRENT' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM driver_pay.statement_files f WHERE f.statement_id=i.id AND f.org_id=p_org_id) THEN RAISE EXCEPTION 'DRIVER_PAY_STATEMENT_PDF_NOT_ARCHIVED' USING ERRCODE='22023'; END IF;
 SELECT * INTO r FROM driver_pay.statement_recipients WHERE org_id=p_org_id AND driver_profile_id=s.driver_profile_id ORDER BY revision DESC LIMIT 1;
 IF NOT FOUND OR r.id IS DISTINCT FROM p_recipient_id OR NOT r.verified OR NOT EXISTS(SELECT 1 FROM public.driver_profiles d JOIN public.user_profiles u ON u.auth_user_id=d.user_id AND u.org_id=d.org_id WHERE d.org_id=p_org_id AND d.id=s.driver_profile_id AND lower(btrim(u.email))=r.email) THEN RAISE EXCEPTION 'DRIVER_PAY_RECIPIENT_NOT_CURRENT' USING ERRCODE='22023'; END IF;
 -- Prevent a duplicate of the same statement, and duplication through a
 -- newly issued revision with unchanged payload after a possible send.
 IF EXISTS(SELECT 1 FROM driver_pay.statement_deliveries d JOIN driver_pay.issued_statements p ON p.id=d.statement_id WHERE d.org_id=p_org_id AND p.settlement_id=s.id AND (d.status IN ('requested','sending','review_required') OR (p.payload=i.payload AND d.status='accepted'))) THEN RAISE EXCEPTION 'DRIVER_PAY_DUPLICATE_OR_AMBIGUOUS_STATEMENT_DELIVERY' USING ERRCODE='23505'; END IF;
 INSERT INTO driver_pay.statement_deliveries(org_id,statement_id,recipient_id,requested_by,request_id,reason)
 VALUES(p_org_id,i.id,r.id,actor.user_id,p_request_id,btrim(p_reason)) RETURNING * INTO q;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'statement_delivery',q.id,'requested',q.reason,jsonb_build_object('statement_id',i.id,'recipient_verification_id',r.id));
 RETURN to_jsonb(q);
END $$;

-- Exactly one claim may initiate a provider request. Interrupted sends are
-- explicitly ambiguous; never reclaim and retry automatically.
CREATE OR REPLACE FUNCTION public.driver_pay_claim_statement_delivery(p_org_id uuid,p_delivery_id uuid,p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q driver_pay.statement_deliveries%ROWTYPE; i driver_pay.issued_statements%ROWTYPE; s driver_pay.locked_settlements%ROWTYPE; r driver_pay.statement_recipients%ROWTYPE; f driver_pay.statement_files%ROWTYPE;
BEGIN
 IF NOT driver_pay.statement_actor_allowed(p_actor,p_org_id,'driver_pay.statements.send') OR NOT driver_pay.statement_actor_allowed(p_actor,p_org_id,'driver_pay.statements.issue') THEN RAISE EXCEPTION 'DRIVER_PAY_STATEMENT_ACCESS_DENIED' USING ERRCODE='42501'; END IF;
 SELECT * INTO q FROM driver_pay.statement_deliveries WHERE org_id=p_org_id AND id=p_delivery_id AND requested_by=p_actor;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_DELIVERY_NOT_FOUND' USING ERRCODE='42501'; END IF;
 SELECT * INTO i FROM driver_pay.issued_statements WHERE id=q.statement_id AND org_id=p_org_id;
 SELECT * INTO s FROM driver_pay.locked_settlements WHERE id=i.settlement_id AND org_id=p_org_id;
 PERFORM driver_pay.ledger_lock(p_org_id,s.driver_profile_id);
 SELECT * INTO q FROM driver_pay.statement_deliveries WHERE id=q.id FOR UPDATE;
 IF q.status<>'requested' THEN RETURN jsonb_build_object('status',q.status); END IF;
 SELECT * INTO r FROM driver_pay.statement_recipients WHERE org_id=p_org_id AND driver_profile_id=s.driver_profile_id ORDER BY revision DESC LIMIT 1;
 IF driver_pay.unreversed_hold(s.id) OR i.payload IS DISTINCT FROM driver_pay.statement_payload(s) OR r.id IS DISTINCT FROM q.recipient_id OR NOT r.verified OR NOT EXISTS(SELECT 1 FROM public.driver_profiles d JOIN public.user_profiles u ON u.auth_user_id=d.user_id AND u.org_id=d.org_id WHERE d.org_id=p_org_id AND d.id=s.driver_profile_id AND lower(btrim(u.email))=r.email) THEN RAISE EXCEPTION 'DRIVER_PAY_DELIVERY_REVIEW_CHANGED' USING ERRCODE='22023'; END IF;
 SELECT * INTO f FROM driver_pay.statement_files WHERE statement_id=i.id AND org_id=p_org_id;
 UPDATE driver_pay.statement_deliveries SET status='sending',started_at=clock_timestamp() WHERE id=q.id;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(p_actor,'staff',p_org_id,'statement_delivery',q.id,'claimed','Manual request; provider outcome not yet known',jsonb_build_object('pdf_sha256',f.pdf_sha256,'recipient_verification_id',r.id));
 RETURN jsonb_build_object('status','claimed','email',r.email,'statement_id',i.id,'pdf_base64',replace(encode(f.pdf_bytes,'base64'),chr(10),''));
END $$;
CREATE OR REPLACE FUNCTION public.driver_pay_finish_statement_delivery(p_org_id uuid,p_delivery_id uuid,p_status text,p_provider_id text,p_error_code text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q driver_pay.statement_deliveries%ROWTYPE;
BEGIN
 IF p_status NOT IN ('accepted','review_required','failed') OR (p_status='accepted' AND (p_provider_id IS NULL OR length(p_provider_id)>200)) OR (p_error_code IS NOT NULL AND p_error_code !~ '^[A-Z0-9_]{1,80}$') THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_DELIVERY_OUTCOME' USING ERRCODE='22023'; END IF;
 UPDATE driver_pay.statement_deliveries SET status=p_status,provider_id=p_provider_id,error_code=p_error_code,finished_at=clock_timestamp() WHERE id=p_delivery_id AND org_id=p_org_id AND status='sending' RETURNING * INTO q;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(NULL,'system',p_org_id,'statement_delivery',q.id,p_status,'Provider outcome; acceptance is not proof of delivery',jsonb_build_object('provider_id',q.provider_id,'error_code',q.error_code));
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION driver_pay.statement_actor_allowed(uuid,uuid,text),public.driver_pay_statement_source(uuid,uuid),public.driver_pay_archive_statement_pdf(uuid,uuid,uuid,text,text),public.driver_pay_verify_statement_recipient(uuid,uuid,text,boolean,text,text,uuid),public.driver_pay_statement_delivery_status(uuid,uuid),public.driver_pay_request_statement_delivery(uuid,uuid,uuid,text,uuid),public.driver_pay_claim_statement_delivery(uuid,uuid,uuid),public.driver_pay_finish_statement_delivery(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_statement_source(uuid,uuid),public.driver_pay_verify_statement_recipient(uuid,uuid,text,boolean,text,text,uuid),public.driver_pay_statement_delivery_status(uuid,uuid),public.driver_pay_request_statement_delivery(uuid,uuid,uuid,text,uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.driver_pay_archive_statement_pdf(uuid,uuid,uuid,text,text),public.driver_pay_claim_statement_delivery(uuid,uuid,uuid),public.driver_pay_finish_statement_delivery(uuid,uuid,text,text,text) TO service_role;
