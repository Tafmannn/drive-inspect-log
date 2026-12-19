-- Batch 01 / part 2: deterministic server-authoritative arithmetic, version 1.
-- This migration does NOT post an earning, release a payable, change a job,
-- create settlement rows or enable a pilot. All amounts on the wire are strings.
-- Day/retainer events are distinct from job segments; part 3 owns eligibility,
-- evidence, deduplication and rate/route provenance, not this pure calculator.

INSERT INTO public.permissions_catalog(key,label,category,description,is_sensitive,created_at) VALUES
 ('driver_pay.calculation.preview','Preview driver pay calculations','driver_pay','Calculate hypothetical amounts for a verified agreement; no posting',true,now()) ON CONFLICT(key) DO NOTHING;
INSERT INTO public.role_permission_templates(role,permission_key,is_allowed,created_at) VALUES
 ('admin','driver_pay.calculation.preview',true,now()),('super_admin','driver_pay.calculation.preview',true,now()),('driver','driver_pay.calculation.preview',false,now()) ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION driver_pay.calc_v1_quantity(ctx jsonb, name text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF NOT driver_pay.valid_rate(ctx->name) THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_MISSING_OR_INVALID_QUANTITY:%',name USING ERRCODE='22023'; END IF;
 RETURN (ctx->>name)::numeric;
END $$;
CREATE OR REPLACE FUNCTION driver_pay.calc_v1_flag(ctx jsonb, name text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF jsonb_typeof(ctx->name) IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_MISSING_OR_INVALID_FLAG:%',name USING ERRCODE='22023'; END IF;
 RETURN (ctx->>name)::boolean;
END $$;
CREATE OR REPLACE FUNCTION driver_pay.calc_v1_minor(amount numeric, exponent integer) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT round(amount * power(10::numeric,exponent),0) $$;
-- Numeric division chooses a working scale before rounding. Use an exact
-- quotient for ratios so even near-half values at the largest supported
-- currency amounts cannot be double-rounded.
CREATE OR REPLACE FUNCTION driver_pay.calc_v1_round_ratio(numerator numeric,denominator numeric) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT sign(numerator)*div(abs(numerator)*2+denominator,denominator*2) $$;
CREATE OR REPLACE FUNCTION driver_pay.calc_v1_line(kind text, minor numeric) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path='' AS $$ SELECT jsonb_build_object('kind',kind,'amount_minor',round(minor,0)::text) $$;

-- Specific variants replace the default. Equal-specificity matches are an
-- error (defence in depth against corrupted/version-incompatible rule data).
CREATE OR REPLACE FUNCTION driver_pay.calc_v1_component(rules jsonb, kind text, ctx jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE c jsonb; selected jsonb; score int; best int:=-1; tie boolean:=false;
BEGIN
 FOR c IN SELECT x FROM jsonb_array_elements(rules->'components') x WHERE x->>'kind'=kind LOOP
  IF c ? 'client_id' AND lower(c->>'client_id') IS DISTINCT FROM lower(ctx->>'client_id') THEN CONTINUE; END IF;
  IF c ? 'vehicle_type' AND c->>'vehicle_type' IS DISTINCT FROM ctx->>'vehicle_type' THEN CONTINUE; END IF;
  score:=(c ? 'client_id')::int+(c ? 'vehicle_type')::int;
  IF score>best THEN selected:=c;best:=score;tie:=false;
  ELSIF score=best THEN tie:=true; END IF;
 END LOOP;
 IF tie THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_AMBIGUOUS_COMPONENT:%',kind USING ERRCODE='22023'; END IF;
 RETURN selected;
END $$;

CREATE OR REPLACE FUNCTION driver_pay.calc_v1_mileage(component jsonb,miles numeric) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE band jsonb; prev numeric:=0; upper_bound numeric; result numeric:=0; last_open boolean:=false;
BEGIN
 IF miles IS NULL OR miles<0 THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_MISSING_OR_INVALID_QUANTITY:planned_miles' USING ERRCODE='22023'; END IF;
 IF NOT(component ? 'bands') THEN RETURN miles*driver_pay.calc_v1_quantity(component,'rate'); END IF;
 FOR band IN SELECT x FROM jsonb_array_elements(component->'bands') x LOOP
   IF last_open THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_INVALID_BANDS' USING ERRCODE='22023'; END IF;
   IF band->'up_to'='null'::jsonb THEN upper_bound:=greatest(miles,prev);last_open:=true;
   ELSE upper_bound:=driver_pay.calc_v1_quantity(band,'up_to'); IF upper_bound<=prev THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_INVALID_BANDS' USING ERRCODE='22023'; END IF; END IF;
   result:=result+greatest(least(miles,upper_bound)-prev,0)*driver_pay.calc_v1_quantity(band,'rate');
   prev:=upper_bound;
 END LOOP;
 IF NOT last_open THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_INVALID_BANDS' USING ERRCODE='22023'; END IF;
 RETURN result;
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
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(ctx) x WHERE x NOT IN ('event','client_id','vehicle_type','scope_confirmed','planned_miles','approved_hours','approved_wait_hours','approved_overnights','approved_reposition_miles','weekend','bank_holiday','urgent','day_fraction','day_other_base_minor','retainer_period','adjustment_amount','adjustment_reason','agreed_abort_hours')) THEN RAISE EXCEPTION 'DRIVER_PAY_CALC_UNKNOWN_INPUT' USING ERRCODE='22023'; END IF;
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
   subtotal:=driver_pay.calc_v1_minor(driver_pay.calc_v1_quantity(rules->'abort','rate'),exponent);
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
      fee:=driver_pay.calc_v1_minor(n*driver_pay.calc_v1_quantity(c,'rate'),exponent);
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

-- Hypothetical preview only. Uses a verified immutable agreement version in
-- the caller's explicitly selected org. Caller inputs MUST NOT become payable
-- facts. The later evidence approval RPC will construct its own context.
CREATE OR REPLACE FUNCTION public.driver_pay_preview_agreement(p_org_id uuid,p_agreement_version_id uuid,p_context jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE v driver_pay.agreement_versions%ROWTYPE;
BEGIN
 PERFORM driver_pay.require_agreement_org(p_org_id,'driver_pay.calculation.preview');
 SELECT * INTO v FROM driver_pay.agreement_versions a WHERE a.id=p_agreement_version_id AND a.org_id=p_org_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'DRIVER_PAY_AGREEMENT_NOT_FOUND' USING ERRCODE='42501'; END IF;
 RETURN driver_pay.calculate_v1(v.rules,v.currency,v.currency_exponent,v.vat_mode,trim_scale(v.vat_rate)::text,p_context)||jsonb_build_object('preview_only',true,'agreement_version_id',v.id);
END $$;
REVOKE ALL ON FUNCTION driver_pay.calc_v1_quantity(jsonb,text),driver_pay.calc_v1_flag(jsonb,text),driver_pay.calc_v1_minor(numeric,integer),driver_pay.calc_v1_line(text,numeric),driver_pay.calc_v1_round_ratio(numeric,numeric),driver_pay.calc_v1_component(jsonb,text,jsonb),driver_pay.calc_v1_mileage(jsonb,numeric),driver_pay.calculate_v1(jsonb,text,integer,text,text,jsonb),public.driver_pay_preview_agreement(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.driver_pay_preview_agreement(uuid,uuid,jsonb) TO authenticated;
