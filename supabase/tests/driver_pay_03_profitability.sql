\ir ../migrations/20261218101400_driver_pay_03_profitability.sql
SELECT pg_temp.make_driver('contribution-day','[{"kind":"per_day","rate":"100","unit":"day"}]','{"mode":"fixed","rate":"20"}');
SELECT pg_temp.make_job('contribution-day1','contribution-day',current_date-2);
SELECT pg_temp.make_job('contribution-day2','contribution-day',current_date-2);
INSERT INTO public.job_pricing(job_id,org_id,total_price)
SELECT job_id,pg_temp.ledger_org(),100.01 FROM fixture_job WHERE label='split1'
ON CONFLICT(job_id) DO UPDATE SET total_price=excluded.total_price;
INSERT INTO public.job_pricing(job_id,org_id,total_price)
SELECT job_id,pg_temp.ledger_org(),100 FROM fixture_job WHERE label IN ('day1','day2','leaver-work','contribution-day1','contribution-day2')
ON CONFLICT(job_id) DO UPDATE SET total_price=excluded.total_price;
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000d1');
SELECT pg_temp.denied('SELECT public.driver_pay_profitability(pg_temp.ledger_org(),current_date-30,current_date)','DRIVER_PAY_ADMIN_ONLY');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000b1');
SELECT pg_temp.denied('SELECT public.driver_pay_profitability(pg_temp.ledger_org(),current_date-30,current_date)','DRIVER_PAY_ORGANISATION_NOT_FOUND');
SELECT pg_temp.as_user('d0300000-0000-0000-0000-0000000000a1');
SELECT pg_temp.approve(pg_temp.record('contribution-day1'));
SELECT pg_temp.approve(pg_temp.record('contribution-day2'));
SELECT pg_temp.agg('contribution-day','day',current_date-2);
DO $$ DECLARE m jsonb; splitid text:=(SELECT job_id::text FROM fixture_job WHERE label='split1'); BEGIN
 m:=public.driver_pay_profitability(pg_temp.ledger_org(),current_date-30,current_date);
 ASSERT (SELECT sum((x->>'revenue_minor')::numeric) FROM jsonb_array_elements(m->'lines') x WHERE x->>'job_id'=splitid)=10001,'shared revenue exactly once';
 ASSERT EXISTS(SELECT 1 FROM jsonb_array_elements(m->'lines') x WHERE x->>'job_id'=splitid AND x->>'driver_profile_id'=(SELECT driver_id::text FROM fixture_driver WHERE label='mileage') AND x->>'revenue_minor'='6000' AND x->>'remuneration_minor'='0' AND x->'issues' ? 'held_earning_excluded');
 ASSERT EXISTS(SELECT 1 FROM jsonb_array_elements(m->'lines') x WHERE x->>'job_id'=splitid AND x->>'driver_profile_id'=(SELECT driver_id::text FROM fixture_driver WHERE label='split') AND x->>'revenue_minor'='4001' AND x->>'remuneration_minor'='0' AND x->'issues' ? 'held_earning_excluded');
 ASSERT (SELECT count(*) FROM jsonb_array_elements(m->'lines') x WHERE x->>'job_id' IN(SELECT job_id::text FROM fixture_job WHERE label IN('contribution-day1','contribution-day2')) AND x->>'remuneration_minor'='5000')=2,'daily entitlement allocated to its two sources once';
 ASSERT (m->'totals'->>'revenue_minor')::numeric=(SELECT sum((x->>'revenue_minor')::numeric) FROM jsonb_array_elements(m->'rows') x);
 ASSERT (m->'totals'->>'remuneration_minor')::numeric=(SELECT sum((x->>'remuneration_minor')::numeric) FROM jsonb_array_elements(m->'rows') x);
 ASSERT (m->'totals'->>'jobs_with_issues')::int>0,'incomplete reports visibly flagged';
 ASSERT NOT EXISTS(SELECT 1 FROM jsonb_array_elements(m->'lines') x WHERE x->>'revenue_minor' !~ '^-?[0-9]+$' OR x->>'expenses_minor' !~ '^-?[0-9]+$');
 ASSERT EXISTS(SELECT 1 FROM jsonb_array_elements(m->'lines') x WHERE x->>'job_id'=(SELECT job_id::text FROM fixture_job WHERE label='leaver-work') AND x->>'remuneration_minor'='10000');
END $$;
RESET ROLE;
\echo PASS: DRIVER PAY BATCH 03 ALLOCATED JOB CONTRIBUTION
