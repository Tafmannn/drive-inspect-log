-- Driver Pay 08: subcontractor terms the version-1 rules could not hold.
--
--  * expense_policy.repaid_percent  {"Train":"50"}  share of a claim repaid
--  * expense_policy.prior_approval  ["Tolls"]       agreed before the spend
--  * waiting.free_minutes           "30"            unpaid start of waiting
--  * abort.stage                    "collection"    fixed fee only on arrival
--
-- Every key is optional and absent from existing agreements, whose amounts,
-- fingerprints and approvals are unchanged. Functions below are the Batch 01
-- definitions with only those rules added. No stored row is rewritten.

ALTER TABLE driver_pay.expense_approvals ADD COLUMN IF NOT EXISTS prior_approval text;
ALTER TABLE driver_pay.expense_approvals DROP CONSTRAINT IF EXISTS expense_approvals_prior_approval_check;
ALTER TABLE driver_pay.expense_approvals ADD CONSTRAINT expense_approvals_prior_approval_check CHECK(prior_approval IS NULL OR length(btrim(prior_approval)) BETWEEN 1 AND 500);

CREATE OR REPLACE FUNCTION driver_pay.validate_agreement_rules(p_org_id uuid, p_rules jsonb) RETURNS void
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
 c jsonb; d jsonb; b jsonb; k text; idx integer; j integer; n integer;
 client uuid; base_count integer; specificity integer; other_specificity integer;
 next_bound numeric; last_bound numeric; bands_count integer;
 base_kinds constant text[] := ARRAY['per_mile','per_job','per_day','hourly','retainer'];
 kinds constant text[] := ARRAY['per_mile','per_job','per_day','hourly','retainer','minimum_job','daily_guarantee','waiting','weekend_uplift','bank_holiday_uplift','overnight','urgent','repositioning'];
BEGIN
 IF p_org_id IS NULL OR jsonb_typeof(p_rules) IS DISTINCT FROM 'object'
    OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_rules) x WHERE x NOT IN ('schema_version','base_stack','rounding','partial_day','hourly_breaks','abort','components','expense_policy'))
    OR p_rules->'schema_version' IS DISTINCT FROM '1'::jsonb
    OR coalesce(p_rules->>'base_stack','') NOT IN ('single','additive')
    OR coalesce(p_rules->>'rounding','') NOT IN ('half_up_per_component')
    OR coalesce(p_rules->>'partial_day','') NOT IN ('full_day','approved_fraction')
    OR p_rules->>'hourly_breaks' IS DISTINCT FROM 'approved_net_hours'
    OR jsonb_typeof(p_rules->'components') IS DISTINCT FROM 'array' THEN
   RAISE EXCEPTION 'DRIVER_PAY_INVALID_RULES' USING ERRCODE='22023';
 END IF;
 n := jsonb_array_length(p_rules->'components');
 IF n NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_COMPONENT_COUNT' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p_rules->'abort') IS DISTINCT FROM 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_rules->'abort') x WHERE x NOT IN ('mode','rate','stage'))
   OR coalesce(p_rules->'abort'->>'mode','') NOT IN ('full_agreed','fixed')
   OR (p_rules->'abort'->>'mode'='fixed' AND NOT driver_pay.valid_rate(p_rules->'abort'->'rate'))
   OR (p_rules->'abort'->>'mode'='full_agreed' AND ((p_rules->'abort') ? 'rate' OR (p_rules->'abort') ? 'stage'))
   OR ((p_rules->'abort') ? 'stage' AND p_rules->'abort'->'stage' IS DISTINCT FROM '"collection"'::jsonb) THEN
   RAISE EXCEPTION 'DRIVER_PAY_INVALID_ABORT_POLICY' USING ERRCODE='22023';
 END IF;
 -- Expense rules are only eligibility, never approval or payable authority.
 IF jsonb_typeof(p_rules->'expense_policy') IS DISTINCT FROM 'object'
   OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_rules->'expense_policy') x WHERE x NOT IN ('allowed_categories','receipt_required','repaid_percent','prior_approval'))
   OR jsonb_typeof(p_rules->'expense_policy'->'allowed_categories') IS DISTINCT FROM 'array'
   OR jsonb_typeof(p_rules->'expense_policy'->'receipt_required') IS DISTINCT FROM 'boolean'
   OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_rules->'expense_policy'->'allowed_categories') x WHERE jsonb_typeof(x) <> 'string' OR length(btrim(x #>> '{}')) NOT BETWEEN 1 AND 100)
   OR (SELECT count(*) FROM jsonb_array_elements(p_rules->'expense_policy'->'allowed_categories')) <> (SELECT count(DISTINCT x) FROM jsonb_array_elements(p_rules->'expense_policy'->'allowed_categories') x) THEN
   RAISE EXCEPTION 'DRIVER_PAY_INVALID_EXPENSE_POLICY' USING ERRCODE='22023';
 END IF;
 -- Both lists may only name claimable categories. A category without a share
 -- is repaid in full; one that is not repaid at all is simply not claimable.
 IF p_rules->'expense_policy' ? 'repaid_percent' THEN
  IF jsonb_typeof(p_rules->'expense_policy'->'repaid_percent') IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_EXPENSE_POLICY' USING ERRCODE='22023'; END IF;
  FOR k,b IN SELECT * FROM jsonb_each(p_rules->'expense_policy'->'repaid_percent') LOOP
   IF NOT (p_rules->'expense_policy'->'allowed_categories' ? k) OR NOT driver_pay.valid_rate(b) THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_EXPENSE_POLICY' USING ERRCODE='22023'; END IF;
   IF (b #>> '{}')::numeric<=0 OR (b #>> '{}')::numeric>100 THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_EXPENSE_POLICY' USING ERRCODE='22023'; END IF;
  END LOOP;
 END IF;
 IF p_rules->'expense_policy' ? 'prior_approval' THEN
  IF jsonb_typeof(p_rules->'expense_policy'->'prior_approval') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_EXPENSE_POLICY' USING ERRCODE='22023'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_rules->'expense_policy'->'prior_approval') x WHERE jsonb_typeof(x)<>'string' OR NOT (p_rules->'expense_policy'->'allowed_categories' ? (x #>> '{}')))
   OR (SELECT count(*)<>count(DISTINCT x) FROM jsonb_array_elements(p_rules->'expense_policy'->'prior_approval') x) THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_EXPENSE_POLICY' USING ERRCODE='22023'; END IF;
 END IF;
 FOR idx IN 0..n-1 LOOP
   c := p_rules->'components'->idx; k := c->>'kind';
   IF jsonb_typeof(c) IS DISTINCT FROM 'object' OR coalesce(k,'') <> ALL(kinds)
      OR EXISTS (SELECT 1 FROM jsonb_object_keys(c) x WHERE x NOT IN ('kind','rate','unit','client_id','vehicle_type','bands','free_minutes')) THEN
     RAISE EXCEPTION 'DRIVER_PAY_INVALID_COMPONENT' USING ERRCODE='22023';
   END IF;
   -- Unpaid minutes at the start of waiting: whole minutes, up to a day.
   IF c ? 'free_minutes' AND (k<>'waiting' OR jsonb_typeof(c->'free_minutes')<>'string' OR c->>'free_minutes' !~ '^[1-9][0-9]{0,3}$' OR length(c->>'free_minutes')>4) THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_FREE_WAITING' USING ERRCODE='22023'; END IF;
   IF c ? 'free_minutes' AND (c->>'free_minutes')::integer>1440 THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_FREE_WAITING' USING ERRCODE='22023'; END IF;
   IF c ? 'client_id' THEN
     IF jsonb_typeof(c->'client_id') IS DISTINCT FROM 'string' OR c->>'client_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_CLIENT_SCOPE' USING ERRCODE='22023'; END IF;
     client := (c->>'client_id')::uuid;
     IF NOT EXISTS (SELECT 1 FROM public.clients x WHERE x.id=client AND x.org_id=p_org_id) THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_CLIENT_SCOPE' USING ERRCODE='22023'; END IF;
   END IF;
   IF c ? 'vehicle_type' AND (jsonb_typeof(c->'vehicle_type') IS DISTINCT FROM 'string' OR length(c->>'vehicle_type') NOT BETWEEN 1 AND 100 OR c->>'vehicle_type' <> lower(btrim(c->>'vehicle_type'))) THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_VEHICLE_SCOPE' USING ERRCODE='22023'; END IF;
   IF c ? 'bands' THEN
     IF k <> 'per_mile' OR c ? 'rate' OR c->>'unit' IS DISTINCT FROM 'graduated_miles' OR jsonb_typeof(c->'bands') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_BANDS' USING ERRCODE='22023'; END IF;
     bands_count:=jsonb_array_length(c->'bands'); last_bound:=0;
     IF bands_count NOT BETWEEN 2 AND 30 THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_BANDS' USING ERRCODE='22023'; END IF;
     FOR j IN 0..bands_count-1 LOOP
       b:=c->'bands'->j;
       IF jsonb_typeof(b) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(b) x WHERE x NOT IN ('up_to','rate')) OR NOT (b ? 'up_to') OR NOT driver_pay.valid_rate(b->'rate') THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_BANDS' USING ERRCODE='22023'; END IF;
       IF j=bands_count-1 THEN
         IF b->'up_to' IS DISTINCT FROM 'null'::jsonb THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_BANDS' USING ERRCODE='22023'; END IF;
       ELSE
         IF NOT driver_pay.valid_rate(b->'up_to') THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_BANDS' USING ERRCODE='22023'; END IF;
         next_bound:=(b->>'up_to')::numeric;
         IF next_bound<=last_bound THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_BANDS' USING ERRCODE='22023'; END IF;
         last_bound:=next_bound;
       END IF;
     END LOOP;
   ELSE
     IF NOT driver_pay.valid_rate(c->'rate') OR NOT coalesce(CASE k
       WHEN 'per_mile' THEN c->>'unit'='mile'
       WHEN 'per_job' THEN c->>'unit'='job'
       WHEN 'per_day' THEN c->>'unit'='day'
       WHEN 'hourly' THEN c->>'unit'='hour'
       WHEN 'retainer' THEN c->>'unit' IN ('week','month')
       WHEN 'minimum_job' THEN c->>'unit'='job'
       WHEN 'daily_guarantee' THEN c->>'unit'='day'
       WHEN 'waiting' THEN c->>'unit'='hour'
       WHEN 'weekend_uplift' THEN c->>'unit' IN ('percent','job')
       WHEN 'bank_holiday_uplift' THEN c->>'unit' IN ('percent','job')
       WHEN 'overnight' THEN c->>'unit'='night'
       WHEN 'urgent' THEN c->>'unit' IN ('percent','job')
       WHEN 'repositioning' THEN c->>'unit'='mile'
       ELSE false END,false) THEN RAISE EXCEPTION 'DRIVER_PAY_INVALID_RATE_OR_UNIT' USING ERRCODE='22023'; END IF;
   END IF;
   specificity := (c ? 'client_id')::int + (c ? 'vehicle_type')::int;
   IF k = ANY(base_kinds) AND specificity > 0 AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_rules->'components') x WHERE x->>'kind'=k AND NOT(x ? 'client_id') AND NOT(x ? 'vehicle_type')) THEN RAISE EXCEPTION 'DRIVER_PAY_MISSING_BASE_FALLBACK' USING ERRCODE='22023'; END IF;
   IF idx > 0 THEN
     FOR j IN 0..idx-1 LOOP
       d:=p_rules->'components'->j;
       IF d->>'kind' <> k THEN CONTINUE; END IF;
       other_specificity := (d ? 'client_id')::int + (d ? 'vehicle_type')::int;
       IF specificity=other_specificity AND (NOT(c ? 'client_id') OR NOT(d ? 'client_id') OR lower(c->>'client_id')=lower(d->>'client_id')) AND (NOT(c ? 'vehicle_type') OR NOT(d ? 'vehicle_type') OR c->>'vehicle_type'=d->>'vehicle_type') THEN
         RAISE EXCEPTION 'DRIVER_PAY_AMBIGUOUS_COMPONENT_SCOPE' USING ERRCODE='22023';
       END IF;
     END LOOP;
   END IF;
 END LOOP;
 SELECT count(DISTINCT x->>'kind') INTO base_count FROM jsonb_array_elements(p_rules->'components') x WHERE x->>'kind'=ANY(base_kinds);
 IF base_count=0 OR (base_count>1 AND p_rules->>'base_stack' <> 'additive') THEN RAISE EXCEPTION 'DRIVER_PAY_AMBIGUOUS_BASE_STACK' USING ERRCODE='22023'; END IF;
END $$;

CREATE OR REPLACE FUNCTION driver_pay.calculate_v1(rules jsonb,currency text,exponent integer,vat_mode text,vat_rate text,ctx jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE
 event text; c jsonb; k text; label text; n numeric; fee numeric; minimum numeric; scale_factor numeric;
 base_minor numeric:=0; subtotal numeric:=0; net_minor numeric; vat_minor numeric; gross_minor numeric;
 day_base numeric:=0; prior_minor numeric; fraction numeric; rate numeric; max_minor numeric;
 lines jsonb:='[]'::jsonb; deferred jsonb:='[]'::jsonb; base_count int:=0; weekend boolean:=false; holiday boolean:=false;
 c_weekend jsonb; c_holiday jsonb; weekend_fee numeric; holiday_fee numeric; abort_mode text; supplied text; has_day_scope boolean;
BEGIN
 IF jsonb_typeof(rules) IS DISTINCT FROM 'object' OR rules->'schema_version' IS DISTINCT FROM '1'::jsonb OR rules->>'rounding' IS DISTINCT FROM 'half_up_per_component' OR jsonb_typeof(rules->'components') IS DISTINCT FROM 'array' OR coalesce(rules->>'base_stack','') NOT IN ('single','additive') OR coalesce(rules->>'partial_day','') NOT IN ('full_day','approved_fraction') OR rules->>'hourly_breaks' IS DISTINCT FROM 'approved_net_hours' THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_INVALID_RULES' USING ERRCODE='22023'; END IF;
 IF currency IS NULL OR currency !~ '^[A-Z]{3}$' OR exponent IS NULL OR exponent NOT BETWEEN 0 AND 4 OR (currency='GBP' AND exponent<>2) OR coalesce(vat_mode,'') NOT IN ('none','exclusive','inclusive') OR NOT driver_pay.valid_rate(to_jsonb(vat_rate)) THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_INVALID_CURRENCY_OR_VAT' USING ERRCODE='22023'; END IF;
 rate:=vat_rate::numeric;
 IF rate>100 OR (vat_mode='none' AND rate<>0) THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_INVALID_CURRENCY_OR_VAT' USING ERRCODE='22023'; END IF;
 scale_factor:=power(10::numeric,exponent); max_minor:=10000000000::numeric*scale_factor-1;
 IF jsonb_typeof(ctx) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_INVALID_INPUT' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(ctx) x WHERE x NOT IN ('event','client_id','vehicle_type','scope_confirmed','planned_miles','approved_hours','approved_wait_hours','approved_overnights','approved_reposition_miles','weekend','bank_holiday','urgent','day_fraction','day_other_base_minor','retainer_period','adjustment_amount','adjustment_reason','agreed_abort_hours','abort_at_collection')) THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_UNKNOWN_INPUT' USING ERRCODE='22023'; END IF;
 event:=ctx->>'event';
 IF coalesce(event,'') NOT IN ('segment','day','retainer','abort','adjustment') THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_INVALID_EVENT' USING ERRCODE='22023'; END IF;
 IF ctx ? 'client_id' AND ctx->'client_id'<>'null'::jsonb AND (jsonb_typeof(ctx->'client_id')<>'string' OR ctx->>'client_id' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_INVALID_SCOPE' USING ERRCODE='22023'; END IF;
 IF ctx ? 'vehicle_type' AND ctx->'vehicle_type'<>'null'::jsonb AND (jsonb_typeof(ctx->'vehicle_type')<>'string' OR length(ctx->>'vehicle_type') NOT BETWEEN 1 AND 100 OR ctx->>'vehicle_type'<>lower(btrim(ctx->>'vehicle_type'))) THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_INVALID_SCOPE' USING ERRCODE='22023'; END IF;

 IF event='adjustment' THEN
  supplied:=ctx->>'adjustment_amount';
  IF jsonb_typeof(ctx->'adjustment_amount') IS DISTINCT FROM 'string' OR supplied !~ '^-?(0|[1-9][0-9]{0,9})(\.[0-9]{1,4})?$' OR jsonb_typeof(ctx->'adjustment_reason') IS DISTINCT FROM 'string' OR length(btrim(ctx->>'adjustment_reason')) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_INVALID_ADJUSTMENT' USING ERRCODE='22023'; END IF;
  subtotal:=driver_pay.calc_v1_minor(supplied::numeric,exponent);
  lines:=lines||driver_pay.calc_v1_line('adjustment',subtotal);
 ELSIF event IN ('day','retainer') THEN
  SELECT EXISTS(SELECT 1 FROM jsonb_array_elements(rules->'components') x WHERE x->>'kind'=ANY(CASE WHEN event='day' THEN ARRAY['per_day','daily_guarantee'] ELSE ARRAY['retainer'] END) AND (x ? 'client_id' OR x ? 'vehicle_type')) INTO has_day_scope;
  IF has_day_scope AND NOT coalesce(ctx->'scope_confirmed'='true'::jsonb,false) THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_AGGREGATE_SCOPE_UNCONFIRMED' USING ERRCODE='22023'; END IF;
  IF event='retainer' THEN
   c:=driver_pay.calc_v1_component(rules,'retainer',ctx);
   IF c IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_NOT_APPLICABLE' USING ERRCODE='22023'; END IF;
   IF coalesce(ctx->>'retainer_period','') NOT IN ('week','month') OR ctx->>'retainer_period' IS DISTINCT FROM c->>'unit' THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_RETAINER_PERIOD_MISMATCH' USING ERRCODE='22023'; END IF;
   subtotal:=driver_pay.calc_v1_minor(driver_pay.calc_v1_quantity(c,'rate'),exponent);
   lines:=lines||driver_pay.calc_v1_line('retainer',subtotal);
  ELSE
   c:=driver_pay.calc_v1_component(rules,'per_day',ctx);
   IF c IS NULL AND driver_pay.calc_v1_component(rules,'daily_guarantee',ctx) IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_NOT_APPLICABLE' USING ERRCODE='22023'; END IF;
   fraction:=driver_pay.calc_v1_quantity(ctx,'day_fraction');
   IF fraction<=0 OR fraction>1 OR (rules->>'partial_day'='full_day' AND fraction<>1) THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_INVALID_DAY_FRACTION' USING ERRCODE='22023'; END IF;
   IF c IS NOT NULL THEN day_base:=driver_pay.calc_v1_minor(driver_pay.calc_v1_quantity(c,'rate')*fraction,exponent); subtotal:=day_base; lines:=lines||driver_pay.calc_v1_line('per_day',day_base); END IF;
   c:=driver_pay.calc_v1_component(rules,'daily_guarantee',ctx);
   IF c IS NOT NULL THEN
    IF jsonb_typeof(ctx->'day_other_base_minor') IS DISTINCT FROM 'string' OR (ctx->>'day_other_base_minor') !~ '^(0|[1-9][0-9]{0,13})$' THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_MISSING_OR_INVALID_QUANTITY:day_other_base_minor' USING ERRCODE='22023'; END IF;
    prior_minor:=(ctx->>'day_other_base_minor')::numeric;
    IF prior_minor>max_minor THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_AMOUNT_LIMIT' USING ERRCODE='22023'; END IF;
    minimum:=driver_pay.calc_v1_minor(driver_pay.calc_v1_quantity(c,'rate')*fraction,exponent);
    fee:=greatest(minimum-day_base-prior_minor,0);lines:=lines||driver_pay.calc_v1_line('daily_guarantee',fee);subtotal:=subtotal+fee;
   END IF;
  END IF;
 ELSE
  abort_mode:=rules->'abort'->>'mode';
  IF event='abort' AND abort_mode='fixed' THEN
   IF rules->'abort' ? 'stage' AND rules->'abort'->'stage' IS DISTINCT FROM '"collection"'::jsonb THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_INVALID_ABORT_POLICY' USING ERRCODE='22023'; END IF;
   subtotal:=driver_pay.calc_v1_minor(driver_pay.calc_v1_quantity(rules->'abort','rate'),exponent);
   -- Collection-only fee: a reviewer must say whether the driver got there.
   IF rules->'abort' ? 'stage' AND NOT driver_pay.calc_v1_flag(ctx,'abort_at_collection') THEN subtotal:=0; END IF;
   lines:=lines||driver_pay.calc_v1_line('abort_fixed',subtotal);
  ELSE
   IF event='abort' AND abort_mode IS DISTINCT FROM 'full_agreed' THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_INVALID_ABORT_POLICY' USING ERRCODE='22023'; END IF;
   FOREACH k IN ARRAY ARRAY['per_day','daily_guarantee','retainer'] LOOP
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(rules->'components') x WHERE x->>'kind'=k) THEN deferred:=deferred||to_jsonb(k); END IF;
   END LOOP;
   -- Full-agreed daily or retainer abort entitlement cannot be inferred from
   -- one vehicle movement; require the explicitly configured fixed abort rate.
   IF event='abort' AND jsonb_array_length(deferred)>0 THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_ABORT_AGGREGATE_POLICY_REQUIRED' USING ERRCODE='22023'; END IF;
   FOREACH k IN ARRAY ARRAY['per_mile','per_job','hourly'] LOOP
    c:=driver_pay.calc_v1_component(rules,k,ctx); IF c IS NULL THEN CONTINUE; END IF;
    base_count:=base_count+1;
    n:=CASE k WHEN 'per_mile' THEN driver_pay.calc_v1_mileage(c,driver_pay.calc_v1_quantity(ctx,'planned_miles')) WHEN 'hourly' THEN driver_pay.calc_v1_quantity(c,'rate')*driver_pay.calc_v1_quantity(ctx,CASE WHEN event='abort' THEN 'agreed_abort_hours' ELSE 'approved_hours' END) ELSE driver_pay.calc_v1_quantity(c,'rate') END;
    fee:=driver_pay.calc_v1_minor(n,exponent);label:=CASE WHEN event='abort' THEN 'abort_'||k ELSE k END;
    lines:=lines||driver_pay.calc_v1_line(label,fee);base_minor:=base_minor+fee;
   END LOOP;
   IF base_count>1 AND rules->>'base_stack'<>'additive' THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_AMBIGUOUS_BASE_STACK' USING ERRCODE='22023'; END IF;
   c:=driver_pay.calc_v1_component(rules,'minimum_job',ctx);
   IF c IS NOT NULL THEN
    IF base_count=0 THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_MINIMUM_WITHOUT_SEGMENT_BASE' USING ERRCODE='22023'; END IF;
    fee:=greatest(driver_pay.calc_v1_minor(driver_pay.calc_v1_quantity(c,'rate'),exponent)-base_minor,0);
    lines:=lines||driver_pay.calc_v1_line(CASE WHEN event='abort' THEN 'abort_minimum_job' ELSE 'minimum_job' END,fee);base_minor:=base_minor+fee;
   END IF;
   subtotal:=base_minor;
   IF event='abort' THEN
    IF base_count=0 THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_NOT_APPLICABLE' USING ERRCODE='22023'; END IF;
   ELSE
    c_weekend:=driver_pay.calc_v1_component(rules,'weekend_uplift',ctx); c_holiday:=driver_pay.calc_v1_component(rules,'bank_holiday_uplift',ctx);
    IF c_weekend IS NOT NULL THEN weekend:=driver_pay.calc_v1_flag(ctx,'weekend'); END IF;
    IF c_holiday IS NOT NULL THEN holiday:=driver_pay.calc_v1_flag(ctx,'bank_holiday'); END IF;
    -- Batch 01 policy: use the larger rounded uplift, not their sum.
    -- A tie is labelled bank holiday, without changing the amount.
    IF weekend AND holiday THEN
     IF base_count=0 AND (c_weekend->>'unit'='percent' OR c_holiday->>'unit'='percent') THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_UPLIFT_WITHOUT_SEGMENT_BASE' USING ERRCODE='22023'; END IF;
     weekend_fee:=CASE WHEN c_weekend->>'unit'='percent' THEN driver_pay.calc_v1_round_ratio(base_minor*driver_pay.calc_v1_quantity(c_weekend,'rate'),100) ELSE driver_pay.calc_v1_minor(driver_pay.calc_v1_quantity(c_weekend,'rate'),exponent) END;
     holiday_fee:=CASE WHEN c_holiday->>'unit'='percent' THEN driver_pay.calc_v1_round_ratio(base_minor*driver_pay.calc_v1_quantity(c_holiday,'rate'),100) ELSE driver_pay.calc_v1_minor(driver_pay.calc_v1_quantity(c_holiday,'rate'),exponent) END;
     IF weekend_fee>holiday_fee THEN holiday:=false; ELSE weekend:=false; END IF;
    END IF;
    FOREACH k IN ARRAY ARRAY['waiting','weekend_uplift','bank_holiday_uplift','overnight','urgent','repositioning'] LOOP
     c:=driver_pay.calc_v1_component(rules,k,ctx); IF c IS NULL THEN CONTINUE; END IF;
     IF k='weekend_uplift' AND NOT weekend THEN CONTINUE; END IF;
     IF k='bank_holiday_uplift' AND NOT holiday THEN CONTINUE; END IF;
     IF k='urgent' AND NOT driver_pay.calc_v1_flag(ctx,'urgent') THEN CONTINUE; END IF;
     IF c->>'unit'='percent' THEN
      IF base_count=0 THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_UPLIFT_WITHOUT_SEGMENT_BASE' USING ERRCODE='22023'; END IF;
      fee:=driver_pay.calc_v1_round_ratio(base_minor*driver_pay.calc_v1_quantity(c,'rate'),100);
     ELSE
      n:=CASE k WHEN 'waiting' THEN driver_pay.calc_v1_quantity(ctx,'approved_wait_hours') WHEN 'overnight' THEN driver_pay.calc_v1_quantity(ctx,'approved_overnights') WHEN 'repositioning' THEN driver_pay.calc_v1_quantity(ctx,'approved_reposition_miles') ELSE 1 END;
      IF k='overnight' AND n<>trunc(n) THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_INVALID_OVERNIGHTS' USING ERRCODE='22023'; END IF;
      IF k='waiting' AND c ? 'free_minutes' THEN
       -- Exact quotient: hours to minutes, less the unpaid minutes.
       fee:=driver_pay.calc_v1_round_ratio(greatest(n*60-driver_pay.calc_v1_quantity(c,'free_minutes'),0)*driver_pay.calc_v1_quantity(c,'rate')*scale_factor,60);
      ELSE
       fee:=driver_pay.calc_v1_minor(n*driver_pay.calc_v1_quantity(c,'rate'),exponent);
      END IF;
     END IF;
     lines:=lines||driver_pay.calc_v1_line(k,fee);subtotal:=subtotal+fee;
    END LOOP;
    IF jsonb_array_length(lines)=0 AND jsonb_array_length(deferred)=0 THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_NOT_APPLICABLE' USING ERRCODE='22023'; END IF;
   END IF;
  END IF;
 END IF;
 IF vat_mode='inclusive' THEN gross_minor:=subtotal;net_minor:=driver_pay.calc_v1_round_ratio(gross_minor*100,100+rate);vat_minor:=gross_minor-net_minor;
 ELSIF vat_mode='exclusive' THEN net_minor:=subtotal;vat_minor:=driver_pay.calc_v1_round_ratio(net_minor*rate,100);gross_minor:=net_minor+vat_minor;
 ELSE net_minor:=subtotal;vat_minor:=0;gross_minor:=subtotal; END IF;
 IF abs(net_minor)>max_minor OR abs(gross_minor)>max_minor OR abs(vat_minor)>max_minor OR EXISTS(SELECT 1 FROM jsonb_array_elements(lines) x WHERE abs((x->>'amount_minor')::numeric)>max_minor) THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_AMOUNT_LIMIT' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('engine_version','driver_pay_v1','event',event,'currency',currency,'currency_exponent',exponent,'vat_mode',vat_mode,'lines',lines,'deferred_components',deferred,'net_minor',round(net_minor,0)::text,'vat_minor',round(vat_minor,0)::text,'gross_minor',round(gross_minor,0)::text);
END $$;

CREATE OR REPLACE FUNCTION driver_pay.work_context(p_manifest jsonb,p_facts jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE k text; ctx jsonb;
BEGIN
 IF jsonb_typeof(p_facts) IS DISTINCT FROM 'object' OR EXISTS(SELECT 1 FROM jsonb_object_keys(p_facts) x WHERE x NOT IN ('approved_hours','approved_wait_hours','approved_overnights','approved_reposition_miles','agreed_abort_hours','bank_holiday','urgent','abort_at_collection')) THEN
  RAISE EXCEPTION 'DRIVER_PAY_INVALID_WORK_FACTS' USING ERRCODE='22023';
 END IF;
 FOR k IN SELECT jsonb_object_keys(p_facts) LOOP
  IF k IN ('bank_holiday','urgent','abort_at_collection') THEN PERFORM driver_pay.calc_v1_flag(p_facts,k);
  ELSE PERFORM driver_pay.calc_v1_quantity(p_facts,k); END IF;
 END LOOP;
 ctx:=p_facts||jsonb_build_object('event',p_manifest->>'event','client_id',p_manifest->'client_id','vehicle_type',p_manifest->'vehicle_type','weekend',extract(isodow FROM (p_manifest->>'work_date')::date) IN (6,7));
 IF p_manifest->'planned_miles'<>'null'::jsonb THEN ctx:=ctx||jsonb_build_object('planned_miles',trim_scale((p_manifest->>'planned_miles')::numeric)::text); END IF;
 RETURN ctx;
END $$;

CREATE OR REPLACE FUNCTION public.driver_pay_review_segment_evidence(p_org_id uuid,p_segment_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE m jsonb; v driver_pay.agreement_versions%ROWTYPE;
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.earnings.view');
 m:=driver_pay.evidence_candidate(p_org_id,p_segment_id);
 SELECT * INTO v FROM driver_pay.agreement_versions x WHERE x.id=(m->>'agreement_version_id')::uuid AND x.org_id=p_org_id;
 -- Guidance for the reviewer, outside the fingerprinted evidence.
 RETURN m||jsonb_build_object('abort_stage_required',m->>'event'='abort' AND v.rules->'abort' ? 'stage',
  'abort_from_status',(SELECT b.from_status FROM public.job_aborts b WHERE b.id=(m->>'abort_id')::uuid),
  'waiting_free_minutes',driver_pay.calc_v1_component(v.rules,'waiting',m)->>'free_minutes');
END $$;

CREATE OR REPLACE FUNCTION driver_pay.expense_candidate(p_org_id uuid,p_expense_id uuid,p_segment_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path='' SET timezone='UTC' AS $$
DECLARE e public.expenses%ROWTYPE; s driver_pay.job_segments%ROWTYPE; a driver_pay.segment_assignments%ROWTYPE;
 v driver_pay.agreement_versions%ROWTYPE; m jsonb; receipts jsonb; minor numeric; repaid numeric; share jsonb; incurred timestamptz; c int;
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
 share:=v.rules->'expense_policy'->'repaid_percent'->e.category;
 repaid:=CASE WHEN share IS NULL THEN minor ELSE driver_pay.calc_v1_round_ratio(minor*(share #>> '{}')::numeric,100) END;
 IF repaid<=0 THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_NOTHING_TO_REPAY' USING ERRCODE='22023'; END IF;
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
  'gross_minor',trunc(repaid)::text,'reported_expense_vat',e.vat_amount,'source_hash',driver_pay.pay_hash(to_jsonb(e)),'receipts',receipts);
 -- Added only when the agreement has the rule, so earlier approvals keep
 -- their fingerprints.
 IF share IS NOT NULL THEN m:=m||jsonb_build_object('claimed_minor',trunc(minor)::text,'repaid_percent',share); END IF;
 IF v.rules->'expense_policy'->'prior_approval' ? e.category THEN m:=m||jsonb_build_object('prior_approval_required',true); END IF;
 RETURN m||jsonb_build_object('fingerprint',driver_pay.pay_hash(m));
END $$;

-- One signature only: the earlier app calls it by name without the new argument.
DROP FUNCTION IF EXISTS public.driver_pay_approve_expense(uuid,uuid,uuid,text,text,text,uuid);
CREATE OR REPLACE FUNCTION public.driver_pay_approve_expense(p_org_id uuid,p_expense_id uuid,p_segment_id uuid,p_fingerprint text,p_review_reference text,p_reason text,p_request_id uuid,p_prior_approval text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor record; a driver_pay.expense_approvals%ROWTYPE; m jsonb; e public.expenses%ROWTYPE; agreed text:=nullif(btrim(p_prior_approval),'');
BEGIN
 SELECT * INTO actor FROM driver_pay.require_agreement_org(p_org_id,'driver_pay.expenses.approve');
 IF p_request_id IS NULL OR p_review_reference IS NULL OR length(btrim(p_review_reference)) NOT BETWEEN 1 AND 500 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION 'DRIVER_PAY_REVIEW_REFERENCE_AND_REASON_REQUIRED' USING ERRCODE='22023'; END IF;
 IF length(agreed)>500 THEN RAISE EXCEPTION 'DRIVER_PAY_PRIOR_APPROVAL_INVALID' USING ERRCODE='22023'; END IF;
 SELECT * INTO e FROM public.expenses x WHERE x.id=p_expense_id AND x.org_id=p_org_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_NOT_FOUND' USING ERRCODE='42501'; END IF;
 -- Serialize receipt reuse within the organisation and all entitlement
 -- changes for this claimant against draft generation.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':expense-approval',0));
 IF e.claimant_driver_profile_id IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':driver:'||e.claimant_driver_profile_id::text,0)); END IF;
 SELECT * INTO a FROM driver_pay.expense_approvals x WHERE x.org_id=p_org_id AND x.request_id=p_request_id;
 IF FOUND THEN
  IF ROW(a.expense_id,a.segment_id,a.fingerprint,a.review_reference,a.reason,a.prior_approval) IS DISTINCT FROM ROW(p_expense_id,p_segment_id,p_fingerprint,btrim(p_review_reference),btrim(p_reason),agreed) THEN RAISE EXCEPTION 'DRIVER_PAY_REQUEST_CONFLICT' USING ERRCODE='23505'; END IF;
  RETURN to_jsonb(a)||jsonb_build_object('gross_minor',a.gross_minor::text);
 END IF;
 IF EXISTS(SELECT 1 FROM driver_pay.expense_approvals x WHERE x.expense_id=e.id) THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_ALREADY_APPROVED' USING ERRCODE='23505'; END IF;
 m:=driver_pay.expense_candidate(p_org_id,p_expense_id,p_segment_id);
 IF m->>'fingerprint' IS DISTINCT FROM p_fingerprint THEN RAISE EXCEPTION 'DRIVER_PAY_EXPENSE_EVIDENCE_CHANGED' USING ERRCODE='22023'; END IF;
 IF m ? 'prior_approval_required' AND agreed IS NULL THEN RAISE EXCEPTION 'DRIVER_PAY_PRIOR_APPROVAL_REQUIRED' USING ERRCODE='22023'; END IF;
 INSERT INTO driver_pay.expense_approvals(org_id,expense_id,driver_profile_id,agreement_version_id,segment_id,assignment_id,expense_date,currency,currency_exponent,gross_minor,fingerprint,manifest,review_reference,reason,approved_by,request_id,approved_at,prior_approval)
 VALUES(p_org_id,e.id,(m->>'driver_profile_id')::uuid,(m->>'agreement_version_id')::uuid,p_segment_id,(m->>'assignment_id')::uuid,e.date,m->>'currency',(m->>'currency_exponent')::smallint,(m->>'gross_minor')::numeric,p_fingerprint,m,btrim(p_review_reference),btrim(p_reason),actor.user_id,p_request_id,clock_timestamp(),agreed) RETURNING * INTO a;
 INSERT INTO driver_pay.audit_events(actor_user_id,actor_role,org_id,entity_type,entity_id,action,reason,new_values)
 VALUES(actor.user_id,actor.role,p_org_id,'expense_approval',a.id,'approved',a.reason,to_jsonb(a));
 RETURN to_jsonb(a)||jsonb_build_object('gross_minor',a.gross_minor::text);
END $$;
REVOKE ALL ON FUNCTION public.driver_pay_approve_expense(uuid,uuid,uuid,text,text,text,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_approve_expense(uuid,uuid,uuid,text,text,text,uuid,text) TO authenticated;
