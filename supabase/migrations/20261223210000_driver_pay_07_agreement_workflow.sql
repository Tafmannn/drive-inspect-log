-- Driver Pay Batch 07: guided agreement workflow.
--  1. shared, per-driver agreement drafts (never payable, never a rate source);
--  2. cancelling a version strictly BEFORE it takes effect;
--  3. refusing daily/guarantee/retainer pay with a "full agreed fee" abort rule,
--     which today activates but cannot be calculated when a job is aborted;
--  4. read models: agreement history and which upcoming jobs keep which rate.
-- No existing agreement, job, earning, settlement or payment row is changed.

-- 1. Drafts -----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS driver_pay.agreement_drafts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org_id uuid NOT NULL REFERENCES public.organisations(id) ON DELETE RESTRICT,
 driver_profile_id uuid NOT NULL REFERENCES public.driver_profiles(id) ON DELETE RESTRICT,
 revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
 payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object' AND pg_column_size(payload) <= 65536),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by uuid NOT NULL,
 UNIQUE (org_id, driver_profile_id)
);
ALTER TABLE driver_pay.agreement_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON driver_pay.agreement_drafts FROM PUBLIC, anon, authenticated, service_role;

-- 2. Cancelled versions -----------------------------------------------------
-- A cancelled version is moved here whole, so every existing reader of
-- agreement_versions ignores it without being changed. The foreign keys on
-- agreement_versions (ON DELETE RESTRICT) refuse the move if anything uses it.
CREATE TABLE IF NOT EXISTS driver_pay.cancelled_agreement_versions (
 version_id uuid PRIMARY KEY,
 agreement_id uuid NOT NULL,
 org_id uuid NOT NULL,
 driver_profile_id uuid NOT NULL,
 version_no integer NOT NULL CHECK (version_no > 0),
 effective_from timestamptz NOT NULL,
 activation_request_id uuid NOT NULL,
 snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
 request_id uuid NOT NULL,
 cancelled_at timestamptz NOT NULL,
 cancelled_by uuid NOT NULL,
 CHECK (cancelled_at < effective_from),
 FOREIGN KEY (agreement_id,org_id,driver_profile_id) REFERENCES driver_pay.agreements(id,org_id,driver_profile_id) ON DELETE RESTRICT,
 UNIQUE (agreement_id, version_no),
 UNIQUE (org_id, request_id),
 UNIQUE (org_id, activation_request_id)
);
ALTER TABLE driver_pay.cancelled_agreement_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON driver_pay.cancelled_agreement_versions FROM PUBLIC, anon, authenticated, service_role;
DROP TRIGGER IF EXISTS cancelled_agreement_versions_immutable ON driver_pay.cancelled_agreement_versions;
CREATE TRIGGER cancelled_agreement_versions_immutable BEFORE UPDATE OR DELETE ON driver_pay.cancelled_agreement_versions FOR EACH ROW EXECUTE FUNCTION driver_pay.reject_agreement_mutation();
DROP TRIGGER IF EXISTS cancelled_agreement_versions_no_truncate ON driver_pay.cancelled_agreement_versions;
CREATE TRIGGER cancelled_agreement_versions_no_truncate BEFORE TRUNCATE ON driver_pay.cancelled_agreement_versions FOR EACH STATEMENT EXECUTE FUNCTION driver_pay.reject_agreement_mutation();

-- agreement_versions keeps its own guard: still immutable, except for deleting
-- a not-yet-effective row whose exact copy is already in the archive above.
CREATE OR REPLACE FUNCTION driver_pay.guard_agreement_version() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 IF TG_OP='DELETE' AND OLD.effective_from > clock_timestamp()
  AND EXISTS (SELECT 1 FROM driver_pay.cancelled_agreement_versions c WHERE c.version_id=OLD.id AND c.snapshot=to_jsonb(OLD)) THEN
  RETURN OLD;
 END IF;
 RAISE EXCEPTION 'DRIVER_PAY_AGREEMENT_IMMUTABLE' USING ERRCODE='42501', HINT='Activate a later agreement version instead';
END $$;
DROP TRIGGER IF EXISTS agreement_versions_immutable ON driver_pay.agreement_versions;
CREATE TRIGGER agreement_versions_immutable BEFORE UPDATE OR DELETE ON driver_pay.agreement_versions FOR EACH ROW EXECUTE FUNCTION driver_pay.guard_agreement_version();

-- 3. Activation -------------------------------------------------------------
CREATE OR REPLACE FUNCTION driver_pay.require_abort_policy(p_rules jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
 IF p_rules->'abort'->>'mode'='full_agreed' AND EXISTS (
  SELECT 1 FROM jsonb_array_elements(p_rules->'components') c WHERE c->>'kind' IN ('per_day','daily_guarantee','retainer')) THEN
  RAISE EXCEPTION 'DRIVER_PAY_FIXED_ABORT_FEE_REQUIRED' USING ERRCODE='22023';
 END IF;
END $$;

-- Same contract as Batch 01, plus: the abort rule above, no replay of a
-- cancelled activation, and version numbers never reused after a cancellation.
CREATE OR REPLACE FUNCTION public.driver_pay_activate_agreement_version(
 p_org_id uuid,p_driver_profile_id uuid,p_effective_from timestamptz,p_verified_reference text,
 p_currency text,p_currency_exponent smallint,p_vat_mode text,p_vat_rate numeric,p_settlement_cycle text,p_rules jsonb,p_reason text,p_request_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a record; ag driver_pay.agreements%ROWTYPE; v driver_pay.agreement_versions%ROWTYPE; last_version integer; last_effective timestamptz;
BEGIN
 SELECT * INTO a FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.agreements.manage');
 -- Serialise concurrent activation for the same organisation and request ID.
 IF p_request_id IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_ID_REQUIRED' USING ERRCODE='22023'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org_id::text||':'||p_request_id::text,0));
 SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.org_id=p_org_id AND x.request_id=p_request_id;
 IF FOUND THEN
   IF ROW(v.driver_profile_id,v.requested_effective_from,v.verified_reference,v.currency,v.currency_exponent,v.vat_mode,v.vat_rate,v.settlement_cycle,v.rules,v.reason)
      IS DISTINCT FROM ROW(p_driver_profile_id,p_effective_from,btrim(p_verified_reference),p_currency,p_currency_exponent,p_vat_mode,p_vat_rate,p_settlement_cycle,p_rules,btrim(p_reason)) THEN
      RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505';
   END IF;
   RETURN to_jsonb(v);
 END IF;
 IF EXISTS (SELECT 1 FROM driver_pay.cancelled_agreement_versions x WHERE x.org_id=p_org_id AND x.activation_request_id=p_request_id) THEN
   RAISE EXCEPTION 'DRIVER_PAY_AGREEMENT_CANCELLED' USING ERRCODE='22023';
 END IF;
 IF p_effective_from IS NOT NULL AND (NOT isfinite(p_effective_from) OR p_effective_from<transaction_timestamp()) THEN RAISE EXCEPTION 'DRIVER_PAY_EFFECTIVE_DATE_IN_PAST' USING ERRCODE='22023'; END IF;
 IF p_verified_reference IS NULL OR length(btrim(p_verified_reference)) NOT BETWEEN 1 AND 500 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_VERIFICATION_AND_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 IF p_currency IS NULL OR p_currency !~ '^[A-Z]{3}$' OR p_currency_exponent IS NULL OR p_currency_exponent NOT BETWEEN 0 AND 4 OR (p_currency='GBP' AND p_currency_exponent<>2) OR p_vat_mode IS NULL OR p_vat_mode NOT IN ('none','exclusive','inclusive') OR p_vat_rate IS NULL OR NOT(p_vat_rate BETWEEN 0 AND 100) OR (p_vat_mode='none' AND p_vat_rate<>0) OR p_settlement_cycle IS NULL OR p_settlement_cycle NOT IN ('weekly','monthly') THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_AGREEMENT_TERMS' USING ERRCODE='22023'; END IF;
 -- Lock the stable payee to prevent concurrent version creation and org drift.
 PERFORM 1 FROM public.driver_profiles dp JOIN public.user_profiles up ON up.auth_user_id=dp.user_id WHERE dp.id=p_driver_profile_id AND dp.org_id=p_org_id AND dp.is_active AND dp.archived_at IS NULL AND up.account_status='active' AND up.org_id=p_org_id FOR UPDATE OF dp;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_NOT_FOUND_OR_INACTIVE' USING ERRCODE='42501'; END IF;
 PERFORM driver_pay.validate_agreement_rules(p_org_id,p_rules);
 PERFORM driver_pay.require_abort_policy(p_rules);
 INSERT INTO driver_pay.agreements(org_id,driver_profile_id,created_by) VALUES(p_org_id,p_driver_profile_id,a.user_id) ON CONFLICT(org_id,driver_profile_id) DO NOTHING;
 SELECT * INTO ag FROM driver_pay.agreements x WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_profile_id FOR UPDATE;
 SELECT x.effective_from INTO last_effective FROM driver_pay.agreement_versions x WHERE x.agreement_id=ag.id ORDER BY x.version_no DESC LIMIT 1;
 IF last_effective IS NOT NULL AND coalesce(p_effective_from,transaction_timestamp())<=last_effective THEN RAISE EXCEPTION 'DRIVER_PAY_EFFECTIVE_DATE_NOT_INCREASING' USING ERRCODE='22023'; END IF;
 SELECT max(n) INTO last_version FROM (SELECT x.version_no n FROM driver_pay.agreement_versions x WHERE x.agreement_id=ag.id UNION ALL SELECT x.version_no FROM driver_pay.cancelled_agreement_versions x WHERE x.agreement_id=ag.id) used;
 INSERT INTO driver_pay.agreement_versions(agreement_id,org_id,driver_profile_id,version_no,effective_from,requested_effective_from,verified_reference,currency,currency_exponent,vat_mode,vat_rate,settlement_cycle,rules,reason,request_id,activated_by)
 VALUES(ag.id,p_org_id,p_driver_profile_id,coalesce(last_version,0)+1,coalesce(p_effective_from,transaction_timestamp()),p_effective_from,btrim(p_verified_reference),p_currency,p_currency_exponent,p_vat_mode,p_vat_rate,p_settlement_cycle,p_rules,btrim(p_reason),p_request_id,a.user_id) RETURNING * INTO v;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values) VALUES(a.user_id,a.role,p_org_id,'agreement_version',v.id,'activated',v.reason,to_jsonb(v));
 RETURN to_jsonb(v);
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_cancel_agreement_version(p_org_id uuid,p_version_id uuid,p_reason text,p_request_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a record; v driver_pay.agreement_versions%ROWTYPE; c driver_pay.cancelled_agreement_versions%ROWTYPE; at_time timestamptz;
BEGIN
 SELECT * INTO a FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.agreements.manage');
 IF p_request_id IS NULL OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_AND_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_org_id::text||':'||p_request_id::text,0));
 SELECT * INTO c FROM driver_pay.cancelled_agreement_versions x WHERE x.org_id=p_org_id AND x.request_id=p_request_id;
 IF FOUND THEN
  IF ROW(c.version_id,c.reason) IS DISTINCT FROM ROW(p_version_id,btrim(p_reason)) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(c);
 END IF;
 -- Same lock order as activation: payee first, so assignment (which share-locks
 -- the payee before resolving a rate) sees either the whole version or none.
 PERFORM 1 FROM public.driver_profiles dp WHERE dp.id=(SELECT x.driver_profile_id FROM driver_pay.agreement_versions x WHERE x.id=p_version_id AND x.org_id=p_org_id) FOR UPDATE;
 SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.id=p_version_id AND x.org_id=p_org_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_AGREEMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 at_time:=clock_timestamp();
 IF v.effective_from<=at_time THEN RAISE EXCEPTION 'DRIVER_PAY_AGREEMENT_ALREADY_STARTED' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.cancelled_agreement_versions(version_id,agreement_id,org_id,driver_profile_id,version_no,effective_from,activation_request_id,snapshot,reason,request_id,cancelled_at,cancelled_by)
 VALUES(v.id,v.agreement_id,v.org_id,v.driver_profile_id,v.version_no,v.effective_from,v.request_id,to_jsonb(v),btrim(p_reason),p_request_id,at_time,a.user_id) RETURNING * INTO c;
 DELETE FROM driver_pay.agreement_versions x WHERE x.id=v.id;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,old_values,new_values) VALUES(a.user_id,a.role,p_org_id,'agreement_version',v.id,'cancelled_before_start',c.reason,to_jsonb(v),to_jsonb(c)-'snapshot');
 RETURN to_jsonb(c);
END $$;

-- Drafts API: last-write-wins is refused; the caller must hold the latest
-- revision (0 = "I believe there is no draft yet").
CREATE OR REPLACE FUNCTION public.driver_pay_save_agreement_draft(p_org_id uuid,p_driver_profile_id uuid,p_payload jsonb,p_expected_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a record; d driver_pay.agreement_drafts%ROWTYPE;
BEGIN
 SELECT * INTO a FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.agreements.manage');
 IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' OR pg_column_size(p_payload)>65536 OR p_expected_revision IS NULL OR p_expected_revision<0 THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_DRAFT' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.driver_profiles dp WHERE dp.id=p_driver_profile_id AND dp.org_id=p_org_id AND dp.is_active AND dp.archived_at IS NULL) THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_NOT_FOUND_OR_INACTIVE' USING ERRCODE='42501'; END IF;
 IF p_expected_revision=0 THEN
  INSERT INTO driver_pay.agreement_drafts(org_id,driver_profile_id,payload,updated_by) VALUES(p_org_id,p_driver_profile_id,p_payload,a.user_id) ON CONFLICT(org_id,driver_profile_id) DO NOTHING RETURNING * INTO d;
 ELSE
  UPDATE driver_pay.agreement_drafts x SET payload=p_payload,revision=x.revision+1,updated_at=now(),updated_by=a.user_id
  WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_profile_id AND x.revision=p_expected_revision RETURNING * INTO d;
 END IF;
 IF d.id IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_DRAFT_CHANGED' USING ERRCODE='23505'; END IF;
 RETURN jsonb_build_object('id',d.id,'revision',d.revision,'updated_at',d.updated_at);
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_discard_agreement_draft(p_org_id uuid,p_driver_profile_id uuid,p_expected_revision integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.agreements.manage');
 DELETE FROM driver_pay.agreement_drafts x WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_profile_id AND x.revision=p_expected_revision;
 IF NOT FOUND AND EXISTS (SELECT 1 FROM driver_pay.agreement_drafts x WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_profile_id) THEN RAISE EXCEPTION 'DRIVER_PAY_DRAFT_CHANGED' USING ERRCODE='23505'; END IF;
 RETURN jsonb_build_object('discarded',true);
END $$;

-- 4. Read models ------------------------------------------------------------
CREATE OR REPLACE FUNCTION driver_pay.staff_name(p_user_id uuid) RETURNS text
LANGUAGE sql STABLE SET search_path = '' AS $$
 SELECT coalesce(nullif(btrim(u.display_name),''),nullif(btrim(u.full_name),''),nullif(btrim(concat_ws(' ',u.first_name,u.last_name)),'')) FROM public.user_profiles u WHERE u.auth_user_id=p_user_id
$$;

CREATE OR REPLACE FUNCTION public.driver_pay_agreement_history(p_org_id uuid,p_driver_profile_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE current_id uuid; versions jsonb; cancelled jsonb; draft jsonb;
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.agreements.view');
 IF p_driver_profile_id IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_REQUIRED' USING ERRCODE='22023'; END IF;
 current_id:=driver_pay.resolve_agreement_at(p_org_id,p_driver_profile_id,now());
 SELECT coalesce(jsonb_agg((to_jsonb(v)-'request_id')||jsonb_build_object('state',CASE WHEN v.id=current_id THEN 'active' WHEN v.effective_from>now() THEN 'scheduled' ELSE 'ended' END,'activated_by_name',driver_pay.staff_name(v.activated_by)) ORDER BY v.version_no DESC),'[]') INTO versions
 FROM driver_pay.agreement_versions v WHERE v.org_id=p_org_id AND v.driver_profile_id=p_driver_profile_id;
 SELECT coalesce(jsonb_agg((c.snapshot-'request_id')||jsonb_build_object('state','cancelled','activated_by_name',driver_pay.staff_name((c.snapshot->>'activated_by')::uuid),'cancelled_at',c.cancelled_at,'cancel_reason',c.reason,'cancelled_by_name',driver_pay.staff_name(c.cancelled_by)) ORDER BY c.version_no DESC),'[]') INTO cancelled
 FROM driver_pay.cancelled_agreement_versions c WHERE c.org_id=p_org_id AND c.driver_profile_id=p_driver_profile_id;
 SELECT jsonb_build_object('revision',d.revision,'payload',d.payload,'updated_at',d.updated_at,'updated_by_name',driver_pay.staff_name(d.updated_by)) INTO draft
 FROM driver_pay.agreement_drafts d WHERE d.org_id=p_org_id AND d.driver_profile_id=p_driver_profile_id;
 RETURN jsonb_build_object('versions',versions,'cancelled',cancelled,'draft',draft);
END $$;

-- Upcoming (not started) work for a driver and the version each job already
-- holds. rate_state: 'locked' keeps version_no; 'missing' was assigned with no
-- agreement and needs an explicit rate; 'open' takes the rate current when its
-- pay plan is made. Mirrors driver_pay.add_segment_assignment.
CREATE OR REPLACE FUNCTION public.driver_pay_agreement_upcoming_jobs(p_org_id uuid,p_driver_profile_id uuid) RETURNS SETOF jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.agreements.view');
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.segments.view');
 IF p_driver_profile_id IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_DRIVER_REQUIRED' USING ERRCODE='22023'; END IF;
 RETURN QUERY
 SELECT jsonb_build_object('id',j.id,'reference',coalesce(nullif(j.external_job_number,''),j.vehicle_reg),'job_date',j.job_date,'pickup_city',j.pickup_city,'delivery_city',j.delivery_city,
  'rate_state',CASE WHEN r.source IS NULL THEN 'open' WHEN r.version_id IS NULL THEN 'missing' ELSE 'locked' END,
  'version_no',(SELECT v.version_no FROM driver_pay.agreement_versions v WHERE v.id=r.version_id),'locked_at',r.locked_at)
 FROM public.jobs j
 LEFT JOIN LATERAL (
  SELECT * FROM (
   (SELECT 1 source,s.agreement_version_id version_id,s.locked_at FROM driver_pay.job_segments z
    JOIN LATERAL (SELECT x.* FROM driver_pay.segment_assignments x WHERE x.segment_id=z.id ORDER BY x.assignment_no DESC LIMIT 1) s ON true
    WHERE z.org_id=p_org_id AND z.job_id=j.id AND z.run_id=j.current_run_id AND s.driver_profile_id=p_driver_profile_id ORDER BY z.segment_no LIMIT 1)
   UNION ALL
   (SELECT 2,c.agreement_version_id,c.captured_at FROM (SELECT x.* FROM driver_pay.assignment_captures x WHERE x.org_id=p_org_id AND x.job_id=j.id AND x.run_id=j.current_run_id ORDER BY x.capture_no DESC LIMIT 1) c
    WHERE NOT c.invalidated AND c.driver_profile_id=p_driver_profile_id AND j.driver_id=p_driver_profile_id)
  ) q ORDER BY source LIMIT 1
 ) r ON true
 WHERE j.org_id=p_org_id AND NOT j.is_hidden AND NOT j.is_test AND j.current_run_id IS NOT NULL AND j.status IN ('new','ready_for_pickup','assigned')
  AND (j.driver_id=p_driver_profile_id OR r.source=1)
 ORDER BY j.job_date NULLS LAST,j.id LIMIT 200;
END $$;

REVOKE ALL ON FUNCTION driver_pay.guard_agreement_version(),driver_pay.require_abort_policy(jsonb),driver_pay.staff_name(uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.driver_pay_activate_agreement_version(uuid,uuid,timestamptz,text,text,smallint,text,numeric,text,jsonb,text,uuid),public.driver_pay_cancel_agreement_version(uuid,uuid,text,uuid),public.driver_pay_save_agreement_draft(uuid,uuid,jsonb,integer),public.driver_pay_discard_agreement_draft(uuid,uuid,integer),public.driver_pay_agreement_history(uuid,uuid),public.driver_pay_agreement_upcoming_jobs(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_activate_agreement_version(uuid,uuid,timestamptz,text,text,smallint,text,numeric,text,jsonb,text,uuid),public.driver_pay_cancel_agreement_version(uuid,uuid,text,uuid),public.driver_pay_save_agreement_draft(uuid,uuid,jsonb,integer),public.driver_pay_discard_agreement_draft(uuid,uuid,integer),public.driver_pay_agreement_history(uuid,uuid),public.driver_pay_agreement_upcoming_jobs(uuid,uuid) TO authenticated;
