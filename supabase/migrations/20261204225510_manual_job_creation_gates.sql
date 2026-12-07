-- A manual booking must be complete before it can become an operational job.
-- Restrictive INSERT policy composes with the existing admin/org access policy.
-- Local drafts never write to jobs; trusted service-role and security-definer
-- replacement/import workflows retain their existing permissions.
-- Existing jobs and status transitions are intentionally unaffected.
CREATE POLICY jobs_require_complete_booking ON public.jobs
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (
    job_source IN ('movex', 'revilo', 'direct', 'other_platform', 'other')
    AND vehicle_reg ~ '[^[:space:]]'
    AND vehicle_make ~ '[^[:space:]]'
    AND vehicle_model ~ '[^[:space:]]'
    AND vehicle_colour ~ '[^[:space:]]'
    AND pickup_contact_name ~ '[^[:space:]]'
    AND pickup_contact_phone ~ '[^[:space:]]'
    AND pickup_address_line1 ~ '[^[:space:]]'
    AND pickup_city ~ '[^[:space:]]'
    AND pickup_postcode ~* '^[[:space:]]*[A-Z]{1,2}[0-9][A-Z0-9]?[[:space:]]*[0-9][A-Z]{2}[[:space:]]*$'
    AND delivery_contact_name ~ '[^[:space:]]'
    AND delivery_contact_phone ~ '[^[:space:]]'
    AND delivery_address_line1 ~ '[^[:space:]]'
    AND delivery_city ~ '[^[:space:]]'
    AND delivery_postcode ~* '^[[:space:]]*[A-Z]{1,2}[0-9][A-Z0-9]?[[:space:]]*[0-9][A-Z]{2}[[:space:]]*$'
    AND (pickup_contact_email IS NULL OR pickup_contact_email ~ '^[[:space:]]*$' OR pickup_contact_email ~ '^[^[:space:]@]+@[^[:space:]@]+$')
    AND (delivery_contact_email IS NULL OR delivery_contact_email ~ '^[[:space:]]*$' OR delivery_contact_email ~ '^[^[:space:]@]+@[^[:space:]@]+$')
    AND status = 'ready_for_pickup'
    AND NOT has_pickup_inspection
    AND NOT has_delivery_inspection
    AND completed_at IS NULL
    AND (
      client_id IS NULL OR EXISTS (
        SELECT 1 FROM public.clients c
        WHERE c.id = jobs.client_id AND c.org_id = jobs.org_id AND c.is_active
      )
    )
    AND (
      driver_id IS NULL OR EXISTS (
        SELECT 1 FROM public.driver_profiles d
        WHERE d.id = jobs.driver_id AND d.org_id = jobs.org_id AND d.is_active
      )
    )
  );
