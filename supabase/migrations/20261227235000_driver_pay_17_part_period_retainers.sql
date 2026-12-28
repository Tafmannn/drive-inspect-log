-- Driver Pay 17: a retainer is paid from the driver's first pay date when that falls part-way through a week or month.
--
-- The owner's decision: the driver gets a share of the retainer for the days from that date. The share is calendar
-- days, because an Axentra week is Monday to Sunday and has no working-day setting: from a Wednesday, 5 of 7 days;
-- from the 15th of a 30-day month, 16 of 30. Before this, the app asked for the whole retainer to be approved and
-- then left it out of the settlement without saying so.
--
--  * driver_pay.retainer_paid_from gives the day a week or month is paid from: its first day, or the first pay date
--    inside it. aggregate_candidate counts only work from that day, and the earning runs from that day, so
--    settlements, reports and corrections treat it as starting on the first pay date with no rule of their own.
--  * calculate_v1 takes the days paid and the days in the period, and works out the share with one rounding.
--  * The first pay date can be corrected until pay is settled, so a retainer may already be approved for days that
--    no longer apply. driver_pay.retainer_replaced finds it. It is held and steps aside, the settlement asks for the
--    period to be reviewed again, and the new approval is for the right days. Putting the date back brings it back.
--
-- Unchanged: whole weeks and months, with the same fingerprints and amounts, and everything that is not a retainer.
-- Forward-only. Rollback: supabase/rollback/20261227235000_driver_pay_17_part_period_retainers.down.sql
CREATE OR REPLACE FUNCTION driver_pay.retainer_paid_from(p_org_id uuid,p_driver_id uuid,p_kind text,p_day date) RETURNS date
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce((SELECT c.starts_on FROM driver_pay.effective_cutoffs c WHERE c.org_id=p_org_id AND c.driver_profile_id=p_driver_id AND c.starts_on>b.began AND c.starts_on<b.next_began),b.began)
 FROM (SELECT date_trunc(p_kind,p_day::timestamp)::date began,(date_trunc(p_kind,p_day::timestamp)+('1 '||p_kind)::interval)::date next_began) b
$$;
-- Approved for a start that is no longer the day its period is paid from, or an adjustment to such a retainer.
CREATE OR REPLACE FUNCTION driver_pay.retainer_replaced(e driver_pay.earning_events) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM driver_pay.earning_events r WHERE r.org_id=e.org_id AND r.id=CASE e.event_kind WHEN 'retainer' THEN e.id WHEN 'adjustment' THEN e.related_earning_id END
  AND r.event_kind='retainer' AND r.period_start<>driver_pay.retainer_paid_from(r.org_id,r.driver_profile_id,r.source_manifest->>'period_kind',r.period_start))
$$;
REVOKE ALL ON FUNCTION driver_pay.retainer_paid_from(uuid,uuid,text,date) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION driver_pay.retainer_replaced(driver_pay.earning_events) FROM PUBLIC,anon,authenticated,service_role;

-- Each edit must match exactly once, so a function that has changed since stops this instead of losing a rule.
DO $$ DECLARE edit record; body text; hits integer; BEGIN
 FOR edit IN SELECT * FROM (VALUES
  -- The pay calculation: a share of the retainer, in whole calendar days, rounded once like every other amount.
  ('driver_pay.calculate_v1(jsonb,text,integer,text,text,jsonb)','''retainer_period'',''adjustment_amount''',
   '''retainer_period'',''retainer_days'',''retainer_period_days'',''adjustment_amount'''),
  ('driver_pay.calculate_v1(jsonb,text,integer,text,text,jsonb)','   subtotal:=driver_pay.calc_v1_minor(driver_pay.calc_v1_quantity(c,''rate''),exponent);
   lines:=lines||driver_pay.calc_v1_line(''retainer'',subtotal);',
   '   IF ctx ?| ARRAY[''retainer_days'',''retainer_period_days''] THEN
    -- Part period: the days from the first pay date, out of all the days in that week or month.
    n:=driver_pay.calc_v1_quantity(ctx,''retainer_days'');fee:=driver_pay.calc_v1_quantity(ctx,''retainer_period_days'');
    IF n<>trunc(n) OR n<1 OR n>=fee OR NOT (CASE ctx->>''retainer_period'' WHEN ''week'' THEN fee=7 ELSE fee IN (28,29,30,31) END) THEN RAISE EXCEPTION ''DRIVER_PAY_CALC_INVALID_RETAINER_DAYS'' USING ERRCODE=''22023''; END IF;
    subtotal:=driver_pay.calc_v1_round_ratio(driver_pay.calc_v1_quantity(c,''rate'')*scale_factor*n,fee);
   ELSE
    subtotal:=driver_pay.calc_v1_minor(driver_pay.calc_v1_quantity(c,''rate''),exponent);
   END IF;
   lines:=lines||driver_pay.calc_v1_line(''retainer'',subtotal);'),
  -- What the period covers: only work from the first pay date, and only the days from it.
  ('driver_pay.aggregate_candidate(uuid,uuid,text,date)',' versions uuid[]:=''{}'';',
   ' began date; versions uuid[]:=''{}'';'),
  ('driver_pay.aggregate_candidate(uuid,uuid,text,date)',' finish:=CASE p_kind WHEN ''day'' THEN p_start WHEN ''week'' THEN p_start+6 ELSE (p_start+INTERVAL ''1 month -1 day'')::date END;
 IF (p_kind=''week'' AND extract(isodow FROM p_start)<>1) OR (p_kind=''month'' AND extract(day FROM p_start)<>1) OR finish>=today THEN',
   ' began:=CASE p_kind WHEN ''day'' THEN p_start ELSE date_trunc(p_kind,p_start::timestamp)::date END;
 finish:=CASE p_kind WHEN ''day'' THEN began WHEN ''week'' THEN began+6 ELSE (began+INTERVAL ''1 month -1 day'')::date END;
 -- A week or month is asked for by its first day, or by the first pay date inside it, which is the start its earning keeps.
 IF p_kind<>''day'' AND p_start<>began AND p_start<>driver_pay.retainer_paid_from(p_org_id,p_driver_id,p_kind,p_start) OR finish>=today THEN'),
  ('driver_pay.aggregate_candidate(uuid,uuid,text,date)',' IF NOT EXISTS(SELECT 1 FROM public.driver_profiles x WHERE x.id=p_driver_id AND x.org_id=p_org_id) THEN RAISE EXCEPTION ''DRIVER_PAY_DRIVER_NOT_FOUND'' USING ERRCODE=''42501''; END IF;
',
   ' IF NOT EXISTS(SELECT 1 FROM public.driver_profiles x WHERE x.id=p_driver_id AND x.org_id=p_org_id) THEN RAISE EXCEPTION ''DRIVER_PAY_DRIVER_NOT_FOUND'' USING ERRCODE=''42501''; END IF;
 -- Earlier days in the period were settled before Axentra, so neither they nor their jobs count here.
 IF p_kind<>''day'' THEN p_start:=driver_pay.retainer_paid_from(p_org_id,p_driver_id,p_kind,p_start); END IF;
'),
  ('driver_pay.aggregate_candidate(uuid,uuid,text,date)','ELSE ctx:=ctx||jsonb_build_object(''retainer_period'',p_kind); END IF;
',
   'ELSE ctx:=ctx||jsonb_build_object(''retainer_period'',p_kind); END IF;
 -- Added only for a part period, so whole weeks and months keep their fingerprints and amounts.
 IF p_start>began THEN ctx:=ctx||jsonb_build_object(''retainer_days'',(finish-p_start+1)::text,''retainer_period_days'',(finish-began+1)::text); END IF;
'),
  -- Approval: one entitlement for each start, and a replaced one does not stop the next.
  ('public.driver_pay_approve_aggregate(uuid,uuid,text,date,text,text,text,text,uuid)','k:=kind||'':''||p_driver_profile_id::text||'':''||to_char(p_period_start,''YYYY-MM-DD'');
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||'':driver:''||p_driver_profile_id::text,0));',
   'PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||'':driver:''||p_driver_profile_id::text,0));
 k:=kind||'':''||p_driver_profile_id::text||'':''||to_char(CASE kind WHEN ''day'' THEN p_period_start ELSE driver_pay.retainer_paid_from(p_org_id,p_driver_profile_id,p_period_kind,p_period_start) END,''YYYY-MM-DD'');'),
  ('public.driver_pay_approve_aggregate(uuid,uuid,text,date,text,text,text,text,uuid)',' finish:=(m->>''period_end'')::date;',
   ' p_period_start:=(m->>''period_start'')::date; finish:=(m->>''period_end'')::date;'),
  ('public.driver_pay_approve_aggregate(uuid,uuid,text,date,text,text,text,text,uuid)','x.period_start<=finish AND x.period_end>=p_period_start)',
   'x.period_start<=finish AND x.period_end>=p_period_start AND NOT driver_pay.retainer_replaced(x))'),
  -- The review says when it replaces a retainer approved before the first pay date changed.
  ('public.driver_pay_review_aggregate(uuid,uuid,text,date)',' RETURN m||jsonb_build_object(''overnight_only'',',
   ' RETURN m||jsonb_build_object(''replaces'',CASE WHEN p_period_kind=''day'' THEN ''[]''::jsonb ELSE coalesce((SELECT jsonb_agg(jsonb_build_object(''gross_minor'',x.gross_minor::text,''currency'',x.currency,''currency_exponent'',x.currency_exponent,
   ''adjustments_minor'',(SELECT sum(y.gross_minor)::text FROM driver_pay.earning_events y WHERE y.org_id=x.org_id AND y.related_earning_id=x.id)) ORDER BY x.created_at,x.id)
  FROM driver_pay.earning_events x WHERE x.org_id=p_org_id AND x.driver_profile_id=p_driver_profile_id AND x.event_kind=''retainer''
   AND x.period_start<=(m->>''period_end'')::date AND x.period_end>=(m->>''period_start'')::date AND driver_pay.retainer_replaced(x)),''[]'') END)
 ||jsonb_build_object(''overnight_only'','),
  -- A retainer approved for days that no longer apply is held, and steps aside from settlements, the ledger and costs.
  ('driver_pay.earning_state(driver_pay.earning_events)',' ELSIF e.event_kind IN (''day'',''retainer'') THEN
',
   ' ELSIF e.event_kind IN (''day'',''retainer'') THEN
  IF e.event_kind=''retainer'' AND driver_pay.retainer_replaced(e) THEN RETURN ''held:DRIVER_PAY_RETAINER_START_CHANGED''; END IF;
'),
  ('driver_pay.draft_sources(uuid,uuid,date)','AND NOT driver_pay.run_replaced(e)',
   'AND NOT driver_pay.run_replaced(e) AND NOT (e.event_kind IN (''retainer'',''adjustment'') AND driver_pay.retainer_replaced(e))'),
  ('driver_pay.earnings_to_settle(uuid,uuid)','AND NOT driver_pay.run_replaced(u.e)',
   'AND NOT driver_pay.run_replaced(u.e) AND NOT ((u.e).event_kind IN (''retainer'',''adjustment'') AND driver_pay.retainer_replaced(u.e))'),
  ('driver_pay.scoped_lines(uuid,date,date,uuid[])','@> jsonb_build_array(jsonb_build_object(''work_record_id'',w.id)))
), direct AS',
   '@> jsonb_build_array(jsonb_build_object(''work_record_id'',w.id)) AND NOT (x.event_kind=''retainer'' AND driver_pay.retainer_replaced(x)))
), direct AS'),
  -- The driver statement says which days a part retainer covers.
  ('driver_pay.statement_line_detail(uuid,integer)',' RETURN jsonb_build_object(''kind'',kind)||coalesce(driver_pay.statement_leg_detail(l.org_id,seg),''{}''::jsonb);
 ELSIF l.source_kind=''expense''',
   ' RETURN jsonb_build_object(''kind'',kind)||coalesce(driver_pay.statement_leg_detail(l.org_id,seg),''{}''::jsonb)
   ||CASE WHEN kind=''retainer'' AND e.calculation_context ? ''retainer_days'' THEN jsonb_build_object(''paid_from'',e.period_start,''days'',(e.calculation_context->>''retainer_days'')::integer,''period_days'',(e.calculation_context->>''retainer_period_days'')::integer) ELSE ''{}''::jsonb END;
 ELSIF l.source_kind=''expense''')
 ) v(fn,was,now) LOOP
  body:=pg_get_functiondef(edit.fn::regprocedure);
  CONTINUE WHEN position(edit.now IN body)>0;
  hits:=(length(body)-length(replace(body,edit.was,'')))/length(edit.was);
  IF hits<>1 THEN RAISE EXCEPTION 'Expected one match in %, found %: %',edit.fn,hits,edit.was; END IF;
  EXECUTE replace(body,edit.was,edit.now);
 END LOOP;
END $$;
