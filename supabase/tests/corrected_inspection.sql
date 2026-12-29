-- Within the disposable driver-pay suite. Seed a damage record after the previous rollback rehearsal.
RESET ROLE;
INSERT INTO public.damage_items(inspection_id,org_id,run_id,area)
SELECT i.id,i.org_id,i.run_id,'existing dent' FROM public.inspections i
WHERE job_id=pg_temp.job19(5) AND type='delivery' AND archived_at IS NULL;
CREATE TEMP TABLE correction_baseline AS SELECT pg_temp.defs19() AS defs;
\ir ../migrations/20261229124000_preserve_corrected_damage.sql
\ir ../migrations/20261229124000_preserve_corrected_damage.sql
\ir ../rollback/20261229124000_preserve_corrected_damage.down.sql
DO $$ BEGIN ASSERT (SELECT defs=pg_temp.defs19() FROM correction_baseline); END $$;
\ir ../migrations/20261229124000_preserve_corrected_damage.sql
SET LOCAL ROLE authenticated;
SELECT pg_temp.as_user((SELECT id::text FROM super9));
DO $$
DECLARE
 original public.inspections:=pg_temp.leg19(5);
 original_damage uuid;
 session_id uuid:=gen_random_uuid();
 result jsonb;
BEGIN
 SELECT id INTO STRICT original_damage FROM public.damage_items
 WHERE inspection_id=original.id AND archived_at IS NULL AND area='existing dent';
 PERFORM pg_temp.move19(5,'delivery_in_progress','Signature correction');
 result:=pg_temp.send19(5,p_session=>session_id);
 ASSERT result->'damageItemIds'='[]'::jsonb;
 ASSERT (pg_temp.leg19(5)).has_damage AND (pg_temp.leg19(5)).damage_declaration='recorded';
 ASSERT (pg_temp.leg19(5)).inspected_at=original.inspected_at;
 ASSERT EXISTS(SELECT FROM public.damage_items WHERE id=original_damage AND archived_at IS NULL);
 PERFORM pg_temp.move19(5,'delivery_in_progress','Additional damage');
 session_id:=gen_random_uuid();
 result:=pg_temp.send19(5,p_session=>session_id,p_damage=>'[{"area":"new dent"}]');
 ASSERT jsonb_array_length(result->'damageItemIds')=1;
 ASSERT (result#>>'{damageItemIds,0}')::uuid<>original_damage;
 ASSERT pg_temp.send19(5,p_session=>session_id)->'damageItemIds'=result->'damageItemIds';
 ASSERT (SELECT count(*) FROM public.damage_items WHERE inspection_id=original.id AND archived_at IS NULL)=2;
END $$;
RESET ROLE;
\echo PASS: CORRECTED INSPECTION PRESERVES DAMAGE AND RETRY LINKS
