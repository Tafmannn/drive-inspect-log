import type { Json, TablesInsert, TablesUpdate } from "@/integrations/supabase/types";
import { BookingConflict } from "./bookingConflict";
import { supabase } from '@/integrations/supabase/client';
import { withMotMessage } from "./motErrors";
import type {
  Job,
  JobWithRelations,
  Inspection,
  DamageItem,
  Photo,
  JobActivityLog,
  InspectionType,
} from './types';
import { type JobStatusValue, JOB_STATUS, ACTIVE_STATUSES, PENDING_STATUSES, ADMIN_ALLOWED_TRANSITIONS } from './statusConfig';
import { logClientEvent } from './logger';
import { kickCustomerNotifications } from './customerNotifyApi';
import { getOrgId } from './orgHelper';
import { inStandardOrder } from './photoOrder';
import { mergePricing, withPricing, withPricingOne, saveJobPricing, omitPricingFields } from './jobPricingApi';
import { validateBooking } from '@/features/jobs/bookingValidation';
import { getClient } from './clientApi';
import { JobCreatedWithFollowupError } from './jobCreationError';

// Statuses that re-open a completed/cancelled job. These go through the
// reopen_job RPC which soft-archives prior evidence and starts a new run.
const REOPEN_TARGET_STATUSES = new Set<string>([
  JOB_STATUS.READY_FOR_PICKUP,
  JOB_STATUS.ASSIGNED,
]);
const REOPENABLE_FROM_STATUSES = new Set<string>([
  JOB_STATUS.COMPLETED,
  JOB_STATUS.CANCELLED,
  JOB_STATUS.ABORTED,
  JOB_STATUS.FAILED,
  JOB_STATUS.POD_READY,
  JOB_STATUS.DELIVERY_COMPLETE,
]);

// ─── Jobs ────────────────────────────────────────────────────────────

export async function listJobs(filter?: { statuses?: string[]; driverProfileId?: string }): Promise<Job[]> {
  let query = supabase.from('jobs').select('*').eq('is_hidden', false).order('job_date', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false });
  if (filter?.statuses?.length) {
    query = query.in('status', filter.statuses);
  }
  if (filter?.driverProfileId) {
    // React Query handles recovery for driver summaries. Avoid nested SDK retries.
    query = query.eq('driver_id', filter.driverProfileId).retry(false);
  }
  const { data, error, status } = await query;
  if (error) {
    if (filter?.driverProfileId) {
      void logClientEvent('active_jobs_read_failed', 'warn', {
        source: 'api', type: 'jobs', message: 'Driver job list request failed', context: { status },
      });
    }
    throw Object.assign(error, { status });
  }
  const jobs = (data ?? []) as Job[];
  // Driver summaries have no access to pricing. Preserve the normal null field shape.
  return filter?.driverProfileId ? mergePricing(jobs, new Map()) : withPricing(jobs);
}

export async function listActiveJobs(driverProfileId?: string): Promise<Job[]> {
  return listJobs({ statuses: ACTIVE_STATUSES as string[], driverProfileId });
}

export async function listCompletedJobs(): Promise<Job[]> {
  const fourteenDaysAgo = new Date();
  fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);
  const { data, error } = await supabase
    .from('jobs')
    .select('*')
    .eq('is_hidden', false)
    .eq('status', JOB_STATUS.COMPLETED)
    .not('completed_at', 'is', null)
    .gte('completed_at', fourteenDaysAgo.toISOString())
    .order('completed_at', { ascending: false });
  if (error) throw error;
  return withPricing((data ?? []) as Job[]);
}

export async function listPendingJobs(): Promise<Job[]> {
  return listJobs({ statuses: PENDING_STATUSES as string[] });
}

export async function getJob(jobId: string): Promise<Job> {
  const { data, error } = await supabase.from('jobs').select('*').eq('id', jobId).single();
  if (error) throw error;
  return withPricingOne(data as Job);
}

export async function getJobWithRelations(jobId: string): Promise<JobWithRelations> {
  // Active-run filter: archived_at IS NULL excludes evidence from prior runs
  // (a job that was reopened by an admin soft-archives the previous run).
  // We additionally constrain by run_id == current_run_id where available so
  // a brand-new run never inherits inspections/damage/photos from a prior
  // cycle even if a row was missed by the archive sweep.
  const [jobRes, inspRes, photoRes, actRes] = await Promise.all([
    supabase.from('jobs').select('*, driver_profiles(display_name, full_name)').eq('id', jobId).single(),
    supabase.from('inspections').select('*').eq('job_id', jobId).is('archived_at', null),
    supabase.from('photos').select('*').eq('job_id', jobId).is('archived_at', null),
    supabase.from('job_activity_log').select('*').eq('job_id', jobId).order('created_at', { ascending: true }),
  ]);
  if (jobRes.error) throw jobRes.error;

  const raw = jobRes.data;
  const currentRun: string | null = raw.current_run_id ?? null;

  // Defensive client-side run filter for inspections (mirrors the photo path).
  const allInspections = (inspRes.data ?? []) as (Inspection & { run_id?: string })[];
  const inspections = allInspections.filter((i) => {
    const rid = i.run_id ?? null;
    if (!currentRun || !rid) return true;
    return rid === currentRun;
  });
  const inspectionIds = inspections.map((i) => i.id);

  const notLoaded: NonNullable<JobWithRelations['notLoaded']> = [];
  if (inspRes.error) notLoaded.push('inspections');
  if (photoRes.error) notLoaded.push('photos');
  if (actRes.error) notLoaded.push('history');

  let damageItems: DamageItem[] = [];
  if (inspectionIds.length > 0) {
    const { data, error: damageError } = await supabase.from('damage_items').select('*').in('inspection_id', inspectionIds).is('archived_at', null);
    if (damageError) notLoaded.push('damage');
    // The generated schema exposes panel_position as Json. Keep the original
    // evidence intact, including legacy coordinates, at the domain boundary.
    const allDamage = data ?? [];
    damageItems = allDamage.filter((d) => {
      const rid = d.run_id ?? null;
      if (!currentRun || !rid) return true;
      return rid === currentRun;
    }) as unknown as DamageItem[];
  }

  // Resolve assigned driver name via FK join, with fallback chain
  const dp = raw.driver_profiles;
  const resolvedDriverName = dp
    ? (dp.display_name || dp.full_name || raw.driver_name)
    : (raw.driver_name || null);

  const activePhotos = ((photoRes.data ?? []) as Photo[]).filter((p) => {
    const rid = p.run_id ?? null;
    if (!currentRun || !rid) return true;
    return rid === currentRun;
  });

  const priced = await withPricingOne(raw as Job);

  return {
    ...priced,
    resolvedDriverName,
    inspections,
    photos: inStandardOrder(activePhotos),
    damage_items: damageItems,
    activity_log: (actRes.data ?? []) as JobActivityLog[],
    ...(notLoaded.length ? { notLoaded } : {}),
  };
}

async function generateJobNumber(): Promise<string> {
  const { data, error } = await supabase.rpc('next_job_number');
  if (error) throw error;
  return data as string;
}

async function validateBookingDriver(driverId: string | null | undefined, orgId: string) {
  if (!driverId) return;
  const { data: driver, error } = await supabase.from('driver_profiles').select('id').eq('id', driverId).eq('org_id', orgId).eq('is_active', true).maybeSingle();
  if (error) throw error;
  if (!driver) throw new Error('Choose an active driver in this organisation.');
}

function validateBookingPrices(amounts: (number | null | undefined)[]) {
  for (const amount of amounts) {
    if (amount != null && (!Number.isFinite(amount) || amount < 0)) throw new Error('Prices and rates must be non-negative numbers.');
  }
}

export async function createJob(input: Partial<Omit<Job, 'id' | 'status' | 'has_pickup_inspection' | 'has_delivery_inspection' | 'completed_at' | 'created_at' | 'updated_at'>> & Pick<Job, 'vehicle_reg' | 'vehicle_make' | 'vehicle_model' | 'vehicle_colour' | 'pickup_contact_name' | 'pickup_contact_phone' | 'pickup_address_line1' | 'pickup_city' | 'pickup_postcode' | 'delivery_contact_name' | 'delivery_contact_phone' | 'delivery_address_line1' | 'delivery_city' | 'delivery_postcode'> & { client_id?: string | null; oneOffJob?: boolean; finalReviewConfirmed: true }): Promise<Job> {
  const { oneOffJob, client_id, finalReviewConfirmed, ...fields } = input;
  const errors = validateBooking(fields, { isEdit: false, clientSelected: !!client_id, oneOff: oneOffJob === true });
  if (Object.keys(errors).length) throw new Error(Object.values(errors).join(' '));
  if (finalReviewConfirmed !== true) throw new Error('Confirm the final booking review before creating the job.');
  if (client_id && oneOffJob) throw new Error('Choose either a client or a one-off job.');
  const orgId = await getOrgId();
  const client = client_id ? await getClient(client_id) : null;
  if (client_id && client?.org_id !== orgId) throw new Error('Client does not belong to this organisation.');
  if (client?.is_active === false) throw new Error('Choose an active client.');
  await validateBookingDriver(fields.driver_id, orgId);
  validateBookingPrices([fields.total_price, fields.rate_per_mile]);
  const payload = { ...fields, org_id: orgId, ...(client ? { client_id: client.id, client_company: client.company || client.name, client_name: client.name, client_email: client.email } : { client_id: null, client_company: null, client_name: null, client_email: null }) };
  if (!payload.external_job_number) {
    payload.external_job_number = await generateJobNumber();
  }
  const { data, error } = await supabase.from('jobs').insert(omitPricingFields(payload) as TablesInsert<"jobs">).select().single();
  if (error) throw withMotMessage(error);
  try {
    await saveJobPricing(data.id, payload);
    await logJobActivity(data.id, 'job_created', undefined, JOB_STATUS.READY_FOR_PICKUP, 'Final booking details reviewed and confirmed', true);
    return await withPricingOne(data as Job);
  } catch (error) {
    // The insert is already committed. Never present a retryable create failure.
    throw new JobCreatedWithFollowupError(data.id, error);
  }
}

export async function updateJob(jobId: string, input: Partial<Job>, expectedUpdatedAt?: string | null): Promise<Job> {
  const jobFields = omitPricingFields(input as Record<string, unknown>);
  if (Object.keys(jobFields).length === 0) {
    // A price-only edit: nothing to write on jobs.
    await saveJobPricing(jobId, input as Record<string, unknown>);
    return getJob(jobId);
  }
  if (expectedUpdatedAt !== undefined && !expectedUpdatedAt) throw new BookingConflict();
  const write = supabase.from("jobs").update(jobFields as TablesUpdate<"jobs">).eq("id", jobId);
  if (expectedUpdatedAt) write.eq("updated_at", expectedUpdatedAt);
  const { data, error } = expectedUpdatedAt ? await write.select().maybeSingle() : await write.select().single();
  if (!error && !data) throw new BookingConflict();
  if (error) throw withMotMessage(error);
  await saveJobPricing(jobId, input as Record<string, unknown>);
  return withPricingOne(data as Job);
}

// Optimistic-concurrency status poke: only writes `status` when the job's
// `updated_at` still matches what we read it as, i.e. nothing has touched
// the row since.
//
// Concurrency bug this closes (found by a load-test drill simulating an
// offline-queue reconnection burst): InspectionFlow's "mark in_progress"
// poke reads the job, checks the status looks early enough, then fires this
// update fire-and-forget. If the driver finishes and submits before that
// write lands, submit_inspection() moves the job past this stage — and the
// poke's write, arriving after, unconditionally overwrote status back to
// pickup_in_progress even though the submission had already completed,
// leaving job.status inconsistent with has_pickup_inspection and the actual
// inspection row. A plain `.in('status', earlyStatuses)` guard isn't enough
// on its own: pickup_complete is a deliberately-allowed "re-do pickup"
// source status, so a stale poke racing a fresh submission can still match
// it. Gating on `updated_at` instead makes the poke a no-op the instant
// *anything* — the real submission included — has touched the row since we
// read it, regardless of what the new value happens to be.
export async function markJobInProgressIfUnchanged(
  jobId: string,
  targetStatus: string,
  expectedUpdatedAt: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from('jobs')
    .update({ status: targetStatus } as TablesUpdate<"jobs">)
    .eq('id', jobId)
    .eq('updated_at', expectedUpdatedAt)
    .select('id');
  if (error) throw withMotMessage(error);
  return (data?.length ?? 0) > 0;
}

// ─── Soft Delete ─────────────────────────────────────────────────────

export async function deleteJob(jobId: string): Promise<void> {
  const job = await getJob(jobId);
  const fromStatus = job.status;
  const { error } = await supabase.from('jobs').update({
    is_hidden: true,
    // Archiving must not turn a cancelled booking back into a chargeable quote.
    status: fromStatus === JOB_STATUS.CANCELLED ? JOB_STATUS.CANCELLED : 'archived',
  }).eq('id', jobId);
  if (error) throw error;
  await logJobActivity(jobId, 'job_deleted', fromStatus, fromStatus === JOB_STATUS.CANCELLED ? JOB_STATUS.CANCELLED : 'archived', 'Soft-deleted by admin');
}

// ─── Admin Status Change ─────────────────────────────────────────────

export async function adminChangeStatus(
  jobId: string,
  newStatus: string,
  notes?: string,
  expectedUpdatedAt?: string,
): Promise<Job> {
  const job = await getJob(jobId);
  const fromStatus = job.status;

  // ─── Validate the transition is allowed (defence in depth: UI also gates this) ───
  const allowed = ADMIN_ALLOWED_TRANSITIONS[fromStatus] ?? [];
  if (!allowed.includes(newStatus as JobStatusValue)) {
    throw new Error(
      `Status transition not allowed: ${fromStatus} → ${newStatus}. ` +
      `Allowed targets from "${fromStatus}": ${allowed.join(', ') || '(none)'}.`,
    );
  }

  // ─── Re-open path: route through reopen_job RPC which soft-archives prior
  //     inspection evidence and starts a fresh run. This prevents stale photos /
  //     damage items from bleeding into the new pickup/delivery cycle. ───
  if (
    REOPEN_TARGET_STATUSES.has(newStatus) &&
    REOPENABLE_FROM_STATUSES.has(fromStatus)
  ) {
    const { error: rpcErr } = await supabase.rpc('reopen_job', {
      p_job_id: jobId,
      p_notes: notes ?? null,
    });
    if (rpcErr) throw rpcErr;
    // If admin requested 'assigned' specifically, flip from ready_for_pickup → assigned
    if (newStatus === JOB_STATUS.ASSIGNED) {
      await updateJob(jobId, { status: JOB_STATUS.ASSIGNED } as Partial<Job>);
      await logJobActivity(jobId, 'admin_status_change', JOB_STATUS.READY_FOR_PICKUP, JOB_STATUS.ASSIGNED, notes || 'Reopened and assigned');
    }
    return await getJob(jobId);
  }

  if (newStatus === JOB_STATUS.CANCELLED) {
    // The trigger records the reason and closes pending requests in this same write.
    // Compare the revision displayed when the office opened the confirmation.
    if (!expectedUpdatedAt || expectedUpdatedAt !== job.updated_at) throw new Error("STALE_JOB_STATE");
    if (!notes || !/^Cancelled by (Axentra|Client)($| — )/.test(notes)) throw new Error("CANCELLATION_SOURCE_REQUIRED");
    return updateJob(jobId, { status: JOB_STATUS.CANCELLED, cancellation_reason: notes }, expectedUpdatedAt);
  }

  const updates: Partial<Job> = { status: newStatus as JobStatusValue };
  // Only true terminal completion sets completed_at. pod_ready / delivery_complete
  // are review states, not completion — counting them as "completed" pollutes
  // dashboards and finance reports.
  if (newStatus === JOB_STATUS.COMPLETED && !job.completed_at) {
    updates.completed_at = new Date().toISOString();
  }

  const updated = await updateJob(jobId, updates);
  await logJobActivity(jobId, 'admin_status_change', fromStatus, newStatus, notes || `Admin changed status from ${fromStatus} to ${newStatus}`);

  return updated;
}

export async function reopenJob(jobId: string, notes?: string): Promise<Job> {
  const { error } = await supabase.rpc('reopen_job', {
    p_job_id: jobId,
    p_notes: notes ?? null,
  });
  if (error) throw error;
  return await getJob(jobId);
}

// ─── Archive (legacy) ────────────────────────────────────────────────

export async function archiveJob(jobId: string): Promise<void> {
  const { error } = await supabase.from('jobs').update({ is_hidden: true }).eq('id', jobId);
  if (error) throw error;
}

export async function restoreJob(jobId: string): Promise<void> {
  const { error } = await supabase.from('jobs').update({ is_hidden: false }).eq('id', jobId);
  if (error) throw error;
}

// ─── Inspections ─────────────────────────────────────────────────────

export async function getInspection(jobId: string, type: InspectionType): Promise<Inspection | null> {
  const { data, error } = await supabase
    .from('inspections')
    .select('*')
    .eq('job_id', jobId)
    .eq('type', type)
    .is('archived_at', null)
    .maybeSingle();
  if (error) throw error;
  return data as Inspection | null;
}

export async function upsertInspection(
  jobId: string,
  type: InspectionType,
  payload: Partial<Inspection>
): Promise<Inspection> {
  const existing = await getInspection(jobId, type);

  if (existing) {
    const { data, error } = await supabase
      .from('inspections')
      .update({ ...payload, updated_at: new Date().toISOString() })
      .eq('id', existing.id)
      .select()
      .single();
    if (error) throw error;
    return data as Inspection;
  } else {
    const orgId = await getOrgId();
    const { data, error } = await supabase
      .from('inspections')
      .insert({ job_id: jobId, type, org_id: orgId, ...payload })
      .select()
      .single();
    if (error) throw error;
    return data as Inspection;
  }
}

export async function submitInspection(
  jobId: string,
  type: InspectionType,
  inspectionPayload: Partial<Inspection>,
  damageItems: Array<Omit<DamageItem, 'id' | 'inspection_id' | 'created_at'>>,
  submissionSessionId?: string | null,
): Promise<{ inspectionId: string; damageItemIds: string[]; submissionSessionId: string | null }> {
  // Atomic submission via Postgres function. The RPC wraps these writes in a
  // single transaction, so dashboards / detail pages can never observe a
  // half-committed state where the inspection exists but job.status / flags
  // disagree:
  //   1. upsert inspection row (active run only)
  //   2. soft-archive prior damage_items, insert new ones
  //   3. update job.has_pickup/delivery_inspection + status
  //   4. write job_activity_log
  // Resubmission protection (already-submitted + blocking status) is enforced
  // server-side and surfaces as `INSPECTION_ALREADY_SUBMITTED`.
  const { data, error } = await supabase.rpc('submit_inspection', {
    p_job_id: jobId,
    p_type: type,
    p_inspection: inspectionPayload as Json,
    p_damage_items: (damageItems as Json) ?? [],
    p_submission_session_id: submissionSessionId ?? null,
  });
  if (error) {
    if (error.message?.includes('INSPECTION_ALREADY_SUBMITTED')) {
      throw new Error(
        `${type} inspection already submitted for this job. Cannot overwrite completed inspection.`,
      );
    }
    throw error;
  }

  const result = (data ?? {}) as {
    inspectionId: string;
    damageItemIds: string[];
    submissionSessionId?: string | null;
    fromStatus?: string;
    toStatus?: string;
  };

  void logClientEvent("inspection_submitted", "info", {
    jobId,
    context: { inspectionType: type, newStatus: result.toStatus },
  });

  // The status change may have queued a customer "collected"/"delivered"
  // email (database trigger); prompt the sender. Fire-and-forget.
  kickCustomerNotifications();

  return {
    inspectionId: result.inspectionId,
    damageItemIds: result.damageItemIds ?? [],
    submissionSessionId: result.submissionSessionId ?? submissionSessionId ?? null,
  };
}

// ─── Rollback Compensation ───────────────────────────────────────────
// Compensates a just-committed submission whose client-side linkage
// patch failed. Targets only rows stamped with the given session id;
// historical runs and prior submissions are never touched.
export async function rollbackInspectionSubmission(
  jobId: string,
  submissionSessionId: string,
  reason?: string,
): Promise<{ archivedInspections: number; archivedDamageItems: number; restoredStatus: string }> {
  const { data, error } = await supabase.rpc('rollback_inspection_submission', {
    p_job_id: jobId,
    p_submission_session_id: submissionSessionId,
    p_reason: reason ?? null,
  });
  if (error) throw error;
  return data as { archivedInspections: number; archivedDamageItems: number; restoredStatus: string };
}

// ─── Photos ──────────────────────────────────────────────────────────

/**
 * Insert a photo row, tagged with the job's active run_id.
 *
 * Run-id resolution priority:
 *   1. payload.run_id when supplied by the caller (e.g. retryUpload passes
 *      the run captured at queue time so a reopened job cannot inherit it).
 *   2. job.current_run_id read from Postgres at insert time.
 *
 * If the caller did NOT supply a run_id and the lookup fails or returns
 * null, we fail safely with RUN_UNVERIFIED rather than attaching evidence
 * to an unknown run. Direct callers that genuinely have no run context
 * (legacy admin tooling) can opt out by passing `run_id: null` explicitly
 * — the explicit null signals "I accept legacy null-run insertion".
 */
export async function insertPhoto(
  payload: Omit<Photo, 'id' | 'created_at'> & { run_id?: string | null },
): Promise<Photo> {
  const orgId = await getOrgId();
  const callerProvidedRun = Object.prototype.hasOwnProperty.call(payload, 'run_id');
  let runId: string | null = payload.run_id ?? null;

  if (!callerProvidedRun) {
    try {
      const { data, error } = await supabase
        .from('jobs')
        .select('current_run_id')
        .eq('id', payload.job_id)
        .maybeSingle();
      if (error) throw error;
      runId = data?.current_run_id ?? null;
      if (!runId) {
        void logClientEvent('photo_insert_run_missing', 'warn', {
          jobId: payload.job_id,
          source: 'storage',
          type: 'upload',
          context: { reason: 'job_has_no_current_run_id' },
        });
        throw new Error('RUN_UNVERIFIED: job has no current_run_id');
      }
    } catch (e) {
      void logClientEvent('photo_insert_run_lookup_failed', 'error', {
        jobId: payload.job_id,
        source: 'storage',
        type: 'upload',
        context: { error: e instanceof Error ? e.message : String(e) },
      });
      throw new Error('RUN_UNVERIFIED: could not resolve current_run_id');
    }
  }

  const { run_id: _ignored, ...rest } = payload;
  const row = { ...rest, org_id: orgId, run_id: runId };

  // Idempotent on backend_ref (see migration
  // 20260927113543_photos_backend_ref_unique_plain): the storage path is
  // deterministic per captured photo, so a retry after the response leg was
  // lost — a very plausible drop on a weak mobile connection right after the
  // insert actually committed — updates the existing row instead of
  // creating a duplicate. Plain insert when backend_ref is absent (no
  // conflict target to upsert on).
  const query = row.backend_ref
    ? supabase.from('photos').upsert(row, { onConflict: 'backend_ref' })
    : supabase.from('photos').insert(row);
  const { data, error } = await query.select().single();
  if (error) throw error;

  // Defensive integrity check: server echoed run_id should match what we
  // intended to write. A mismatch would indicate trigger interference.
  const writtenRun = data?.run_id ?? null;
  if (runId && writtenRun && writtenRun !== runId) {
    void logClientEvent('photo_insert_run_mismatch', 'error', {
      jobId: payload.job_id,
      source: 'storage',
      type: 'upload',
      context: { intended: runId, written: writtenRun, photoId: data?.id },
    });
  }

  return data as Photo;
}

// ─── Job Completion (validated server-side) ──────────────────────────
// Centralized terminal completion path. POD review surfaces MUST call
// this instead of writing status='completed' directly so we get the
// validated transition + activity log entry every time.
export async function completeJobRpc(jobId: string, notes?: string): Promise<Job> {
  const { data, error } = await supabase.rpc('complete_job', {
    p_job_id: jobId,
    p_notes: notes ?? null,
  });
  if (error) {
    if (error.message?.includes('INVALID_COMPLETION_TRANSITION')) {
      throw new Error('This job cannot be completed from its current status.');
    }
    if (error.message?.includes('ADMIN_OR_SUPER_ADMIN_ONLY')) {
      throw new Error('Only an admin or super-admin can complete this job.');
    }
    throw error;
  }
  return data as Job;
}

/**
 * Close a job after POD review although some evidence is missing. The reason is kept on the job. If the
 * delivery signatures are missing it also stands in for them in Driver Pay, which `deliveryConfirmed` reports.
 */
export async function completeJobWithOverride(jobId: string, reason: string): Promise<{ deliveryConfirmed: boolean }> {
  // The generated types do not know this function yet (the same cast the status override uses).
  const { data, error } = await supabase.rpc('complete_job_with_override' as never, { p_job_id: jobId, p_reason: reason.trim() } as never);
  if (error) {
    const text = error.message ?? '';
    if (text.includes('INVALID_COMPLETION_TRANSITION')) throw new Error('This job cannot be completed from its current status.');
    if (text.includes('ADMIN_OR_SUPER_ADMIN_ONLY')) throw new Error('Only an admin or super-admin can complete this job.');
    if (text.includes('REASON_REQUIRED')) throw new Error('Enter a reason of at least 5 characters.');
    throw error;
  }
  return { deliveryConfirmed: (data as { deliveryConfirmed?: boolean } | null)?.deliveryConfirmed === true };
}

// ─── Activity Log ────────────────────────────────────────────────────

export async function logJobActivity(
  jobId: string,
  action: string,
  fromStatus?: string,
  toStatus?: string,
  notes?: string,
  strict = false,
): Promise<void> {
  const orgId = await getOrgId();
  const { error } = await supabase.from('job_activity_log').insert({
    job_id: jobId,
    action,
    from_status: fromStatus ?? null,
    to_status: toStatus ?? null,
    notes: notes ?? null,
    org_id: orgId,
  });
  if (strict && error) throw error;
}

// ─── Dashboard Counts ────────────────────────────────────────────────
// Uses count-only (head: true) queries to avoid transferring full row data.

export async function getDashboardCounts(): Promise<{
  activeJobs: number;
  completedLast14Days: number;
  pending: number;
}> {
  const fourteenDaysAgo = new Date();
  fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);

  const [activeRes, completedRes, pendingRes] = await Promise.all([
    supabase
      .from('jobs')
      .select('id', { count: 'exact', head: true })
      .eq('is_hidden', false)
      .in('status', ACTIVE_STATUSES as string[]),
    supabase
      .from('jobs')
      .select('id', { count: 'exact', head: true })
      .eq('is_hidden', false)
      .eq('status', JOB_STATUS.COMPLETED)
      .not('completed_at', 'is', null)
      .gte('completed_at', fourteenDaysAgo.toISOString()),
    supabase
      .from('jobs')
      .select('id', { count: 'exact', head: true })
      .eq('is_hidden', false)
      .in('status', PENDING_STATUSES as string[]),
  ]);

  if (activeRes.error) throw activeRes.error;
  if (completedRes.error) throw completedRes.error;
  if (pendingRes.error) throw pendingRes.error;

  return {
    activeJobs: activeRes.count ?? 0,
    completedLast14Days: completedRes.count ?? 0,
    pending: pendingRes.count ?? 0,
  };
}
