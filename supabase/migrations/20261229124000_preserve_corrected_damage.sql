-- Preserve prior damage during a same-run correction. Retry responses must contain
-- only this submission's IDs because queued damage photos use positional links.
DO $migration$
DECLARE
 body text := pg_get_functiondef('public.submit_inspection(uuid,text,jsonb,jsonb,uuid)'::regprocedure);
 edit record;
BEGIN
 IF position('v_saved_damage boolean;' in body) > 0 THEN RETURN; END IF;
 FOR edit IN SELECT * FROM (VALUES
  ($old$  v_existing_inspected_at timestamptz;$old$, $new$  v_existing_inspected_at timestamptz;
  v_correction boolean;
  v_saved_damage boolean;$new$, 1),
  ($old$       WHERE inspection_id = v_idempotent_id
         AND archived_at IS NULL;$old$, $new$       WHERE inspection_id = v_idempotent_id
         AND submission_session_id = p_submission_session_id
         AND archived_at IS NULL;$new$, 2),
  ($old$  IF v_existing_id IS NOT NULL THEN
    UPDATE public.inspections$old$, $new$  v_correction := v_existing_inspected_at IS NOT NULL AND
    ((p_type='pickup' AND v_current_status='pickup_in_progress') OR
     (p_type='delivery' AND v_current_status='delivery_in_progress'));
  IF v_correction AND EXISTS (
    SELECT FROM public.inspections WHERE id=v_existing_id AND run_id IS NOT NULL AND run_id IS DISTINCT FROM v_run_id
  ) THEN
    RAISE EXCEPTION 'INSPECTION_RUN_CHANGED';
  END IF;
  v_saved_damage := v_correction AND EXISTS (
    SELECT FROM public.damage_items WHERE inspection_id=v_existing_id AND archived_at IS NULL
  );
  IF v_existing_id IS NOT NULL THEN
    UPDATE public.inspections$new$, 1),
  ($old$           has_damage         = (jsonb_array_length(COALESCE(p_damage_items,'[]'::jsonb)) > 0),
           damage_declaration = CASE WHEN (p_inspection->>'damage_declaration') IN ('none_found','recorded')$old$, $new$           has_damage         = v_saved_damage OR jsonb_array_length(COALESCE(p_damage_items,'[]'::jsonb)) > 0,
           damage_declaration = CASE WHEN v_saved_damage OR jsonb_array_length(COALESCE(p_damage_items,'[]'::jsonb)) > 0 THEN 'recorded'
                                     WHEN (p_inspection->>'damage_declaration') IN ('none_found','recorded')$new$, 1),
  ($old$  IF v_existing_id IS NOT NULL OR jsonb_array_length(COALESCE(p_damage_items,'[]'::jsonb)) > 0 THEN$old$, $new$  IF NOT v_correction AND (v_existing_id IS NOT NULL OR jsonb_array_length(COALESCE(p_damage_items,'[]'::jsonb)) > 0) THEN$new$, 1)
 ) AS edits(before_text,after_text,expected) LOOP
   IF cardinality(string_to_array(body,edit.before_text))-1 <> edit.expected THEN
     RAISE EXCEPTION 'Unexpected submit_inspection definition at %',left(edit.before_text,60);
   END IF;
   body := replace(body,edit.before_text,edit.after_text);
 END LOOP;
 EXECUTE body;
END $migration$;
