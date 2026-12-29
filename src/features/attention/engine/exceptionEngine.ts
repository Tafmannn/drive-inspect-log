import { displayJobNumber } from "@/lib/displayJobNumber";
/**
 * Attention Center – Exception derivation engine.
 * Derives exception records from raw DB rows. Pure logic, no fetching.
 */

import { ATTENTION_THRESHOLDS as T } from "../config/thresholds";
import type { AttentionException, ExceptionSeverity } from "../types/exceptionTypes";
import type { Tables } from "@/integrations/supabase/types";

/** Use the DB row type which includes org_id and all status values */
type JobRow = Tables<"jobs">;

/* ── helpers ────────────────────────────────────────────────────── */

function stablePart(value: string | undefined, fallback: string): string {
  const text = (value ?? fallback).toLowerCase().trim();
  const slug = text.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug || fallback;
}

function hashText(value: string): string {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = Math.imul(31, hash) + value.charCodeAt(i) | 0;
  }
  return Math.abs(hash).toString(36);
}

/**
 * Stable ID so acknowledgements survive refetches/navigation.
 *
 * IMPORTANT: several exceptions embed a *live* value in their title/detail
 * (elapsed minutes for timing, "expires in Nd" for compliance, a running
 * failure count). Hashing those strings would make the ID change every
 * minute/day, so an acknowledgement keyed on it would never stick. Callers
 * that carry such volatile display text MUST pass an explicit `stableKey`
 * (a value that identifies the exception, not its current wording); the
 * title/detail fallback is only for exceptions whose text is already stable.
 */
function stableExcId(
  partial: Omit<AttentionException, "id">,
  stableKey?: string,
): string {
  const jobPart = partial.jobId ?? "global";
  if (stableKey) return `${partial.category}:${jobPart}:${stableKey}`;
  const titlePart = stablePart(partial.title, "exception");
  const detailPart = hashText(partial.detail ?? "");
  return `${partial.category}:${jobPart}:${titlePart}:${detailPart}`;
}

function minutesAgo(iso: string): number {
  return (Date.now() - new Date(iso).getTime()) / 60_000;
}

function exc(
  partial: Omit<AttentionException, "id">,
  stableKey?: string,
): AttentionException {
  return { ...partial, id: stableExcId(partial, stableKey) };
}

/* ── Timing exceptions ─────────────────────────────────────────── */

export function deriveTimingExceptions(
  jobs: JobRow[],
  orgLookup?: Map<string, string>,
): AttentionException[] {
  const out: AttentionException[] = [];

  for (const j of jobs) {
    const orgName = orgLookup?.get(j.org_id) ?? undefined;
    const base = { jobId: j.id, jobNumber: displayJobNumber(j.external_job_number, j.vehicle_reg), orgId: j.org_id, orgName };

    // Issue #7: No dedicated pickup_started_at / delivery_started_at / pod_ready_at
    // columns exist in the schema. Fallback to updated_at is the only option.
    const ts = j.updated_at;

    // NOTE: newly created / assigned jobs (ready_for_pickup, assigned) are
    // deliberately NOT flagged here. A "No pickup started" countdown used to
    // fire 30 minutes after creation, which flooded admins with alerts for
    // jobs that simply hadn't been scheduled to start yet. Timing alerts now
    // begin only once a driver actually starts work on a job.
    if (j.status === "pickup_in_progress" && minutesAgo(ts) > T.pickupInProgressMinutes) {
      out.push(exc({
        ...base, severity: "high", category: "timing",
        title: "Pickup taking too long",
        detail: `${Math.round(minutesAgo(ts))}m in pickup — threshold ${T.pickupInProgressMinutes}m`,
        createdAt: ts,
        actionLabel: "View job", actionRoute: `/jobs/${j.id}`,
      }, "pickup-too-long"));
    }

    if (j.status === "delivery_in_progress" && minutesAgo(ts) > T.deliveryInProgressMinutes) {
      out.push(exc({
        ...base, severity: "high", category: "timing",
        title: "Delivery taking too long",
        detail: `${Math.round(minutesAgo(ts))}m in delivery — threshold ${T.deliveryInProgressMinutes}m`,
        createdAt: ts,
        actionLabel: "View job", actionRoute: `/jobs/${j.id}`,
      }, "delivery-too-long"));
    }

    if (j.status === "pod_ready" && minutesAgo(ts) > T.podReadyDelayMinutes) {
      out.push(exc({
        ...base, severity: "medium", category: "timing",
        title: "POD generation delayed",
        detail: `${Math.round(minutesAgo(ts))}m since POD_READY — threshold ${T.podReadyDelayMinutes}m`,
        createdAt: ts,
        actionLabel: "View job", actionRoute: `/jobs/${j.id}`,
      }, "pod-delayed"));
    }
  }
  return out;
}

/* ── Evidence exceptions ───────────────────────────────────────── */

function contextText(context: unknown, key: string): string | undefined {
  if (!context || typeof context !== "object") return undefined;
  const value = (context as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

export interface InspectionRow {
  type?: string;
  run_id?: string | null;
  id: string;
  job_id: string;
  org_id: string;
  driver_signature_url: string | null;
  customer_signature_url: string | null;
}

/**
 * True for a log entry that records a genuine upload failure.
 *
 * pendingUploads logs `photo_upload_failed` (warn, reason "stale_run_purged")
 * for every queued photo it deliberately discards because the job's evidence
 * run changed. That is housekeeping working as designed, and it logs one entry
 * per photo in a burst, so counting them raised a false "Repeated upload
 * failures" alert on healthy jobs.
 */
export function isGenuineUploadFailure(l: { event: string; context?: unknown }): boolean {
  if (l.event !== "photo_upload_failed" && l.event !== "upload_failed") return false;
  return contextText(l.context, "reason") !== "stale_run_purged";
}

export function deriveEvidenceExceptions(
  completedJobs: JobRow[],
  inspections: InspectionRow[],
  logEntries: { event: string; job_id: string | null; created_at: string; context: unknown }[],
  orgLookup?: Map<string, string>,
): AttentionException[] {
  const out: AttentionException[] = [];
  const inspByJob = new Map<string, InspectionRow[]>();
  for (const i of inspections) {
    const arr = inspByJob.get(i.job_id) ?? [];
    arr.push(i);
    inspByJob.set(i.job_id, arr);
  }

  for (const j of completedJobs) {
    const orgName = orgLookup?.get(j.org_id) ?? undefined;
    const base = { jobId: j.id, jobNumber: displayJobNumber(j.external_job_number, j.vehicle_reg), orgId: j.org_id, orgName };
    const insps = (inspByJob.get(j.id) ?? []).filter(i =>
      !j.current_run_id || !i.run_id || j.current_run_id === i.run_id);
    if (!insps.length) continue;

    // A signed collection cannot satisfy a delivery. For duplicates within
    // the same stage, keep the existing rule that any signed copy suffices.
    const missing = (field: "driver_signature_url" | "customer_signature_url") =>
      [...new Set(insps.map(i => i.type))].filter(stage =>
        !insps.some(i => i.type === stage && i[field]?.trim()))
        .map(stage => {
          if (stage === "pickup") return "Collection";
          return stage === "delivery" ? "Delivery" : "Inspection";
        });
    const driver = missing("driver_signature_url");
    const customer = missing("customer_signature_url");

    if (driver.length) {
      out.push(exc({
        ...base, severity: "high", category: "evidence",
        title: "Missing driver signature",
        detail: `${driver.join(" and ")} · missing driver signature`,
        createdAt: j.completed_at ?? j.updated_at,
        actionLabel: "Review inspection", actionRoute: `/jobs/${j.id}`,
      }, "missing-driver-signature"));
    }
    if (customer.length) {
      out.push(exc({
        ...base, severity: "medium", category: "evidence",
        title: "Missing customer signature",
        detail: `${customer.join(" and ")} · missing customer signature`,
        createdAt: j.completed_at ?? j.updated_at,
        actionLabel: "Review inspection", actionRoute: `/jobs/${j.id}`,
      }, "missing-customer-signature"));
    }
  }

  // Signature resolution failures
  const sigFailures = logEntries.filter(l => l.event === "signature_resolve_failed");
  for (const l of sigFailures) {
    out.push(exc({
      jobId: l.job_id ?? undefined,
      orgId: contextText(l.context, "org_id"),
      severity: "high", category: "evidence",
      title: "Signature resolution failed",
      detail: contextText(l.context, "originalUrl")?.slice(0, 80) ?? "Could not resolve signature URL",
      createdAt: l.created_at,
      // There is no /admin/logs route — open the job whose signature failed
      // (the POD shows the broken image), else the super-admin error feed.
      actionLabel: l.job_id ? "Open job" : "Open logs",
      actionRoute: l.job_id ? `/jobs/${l.job_id}` : "/super-admin/errors",
    }));
  }

  // Issue #3: Restrict upload failures to last 24h only.
  // logEntries are already filtered to 24h in the data hook, but we enforce
  // the cutoff here too for engine-level correctness regardless of caller.
  const cutoff24h = new Date(Date.now() - 24 * 3600_000).toISOString();
  const uploadFailures = logEntries.filter(l =>
    isGenuineUploadFailure(l) &&
    l.created_at >= cutoff24h
  );
  const failsByJob = new Map<string, { count: number; latestAt: string }>();
  for (const l of uploadFailures) {
    if (l.job_id) {
      const prev = failsByJob.get(l.job_id);
      failsByJob.set(l.job_id, {
        count: (prev?.count ?? 0) + 1,
        latestAt: prev && prev.latestAt > l.created_at ? prev.latestAt : l.created_at,
      });
    }
  }
  for (const [jobId, { count, latestAt }] of failsByJob) {
    if (count >= T.repeatedUploadFailuresCount) {
      out.push(exc({
        jobId,
        severity: "high", category: "evidence",
        title: "Repeated upload failures",
        detail: `${count} upload failures in last 24h`,
        createdAt: latestAt,
        actionLabel: "View job", actionRoute: `/jobs/${jobId}`,
      }, "repeated-upload-failures"));
    }
  }

  return out;
}

/* ── Sync exceptions (legacy: from client_logs only) ───────────── */

export function deriveSyncExceptions(
  logEntries: { event: string; created_at: string; context: unknown }[],
): AttentionException[] {
  const out: AttentionException[] = [];

  // Issue #4: duplicate_job_skipped is always low severity
  const dupes = logEntries.filter(l => l.event === "duplicate_job_skipped");
  for (const l of dupes) {
    out.push(exc({
      severity: "low", category: "sync",
      title: "Duplicate row skipped",
      detail: JSON.stringify(l.context ?? {}).slice(0, 100),
      createdAt: l.created_at,
      actionLabel: "Open logs", actionRoute: "/super-admin/errors",
    }));
  }

  return out;
}

/* ── State exceptions ──────────────────────────────────────────── */

export function deriveStateExceptions(
  logEntries: { event: string; job_id: string | null; created_at: string; context: unknown }[],
): AttentionException[] {
  const out: AttentionException[] = [];

  const blockedTransitions = logEntries.filter(l => l.event === "blocked_status_transition");
  for (const l of blockedTransitions) {
    // Issue #5: Use /admin/logs instead of generic /admin when no job_id
    const fallbackRoute = "/admin/logs";
    out.push(exc({
      jobId: l.job_id ?? undefined,
      severity: "high", category: "state",
      title: "Blocked status transition",
      detail: `Attempted: ${contextText(l.context, "from") ?? "?"} → ${contextText(l.context, "to") ?? "?"}`,
      createdAt: l.created_at,
      actionLabel: "View job", actionRoute: l.job_id ? `/jobs/${l.job_id}` : fallbackRoute,
    }));
  }

  const blockedResubmit = logEntries.filter(l => l.event === "blocked_inspection_resubmit");
  for (const l of blockedResubmit) {
    const fallbackRoute = "/admin/logs";
    out.push(exc({
      jobId: l.job_id ?? undefined,
      severity: "medium", category: "state",
      title: "Blocked inspection resubmission",
      detail: contextText(l.context, "reason") ?? "Inspection already submitted",
      createdAt: l.created_at,
      actionLabel: "View job", actionRoute: l.job_id ? `/jobs/${l.job_id}` : fallbackRoute,
    }));
  }

  return out;
}

/* ── Compliance exceptions (onboarding docs + driver profiles) ──── */

interface OnboardingDocRow {
  id: string;
  related_type: string;
  related_id: string;
  document_type: string;
  expires_at: string | null;
  org_id: string;
}

interface DriverComplianceRow {
  user_id: string;
  full_name: string | null;
  org_id: string;
  licence_expiry: string | null;
  right_to_work: string | null;
  bank_captured: boolean | null;
  is_active: boolean | null;
  archived_at: string | null;
}

function daysUntil(iso: string): number {
  return Math.floor((new Date(iso).getTime() - Date.now()) / 86_400_000);
}

export function deriveComplianceExceptions(
  documents: OnboardingDocRow[],
  drivers: DriverComplianceRow[],
  driverNameLookup?: Map<string, string>,
  orgLookup?: Map<string, string>,
  /** driver_profiles.id → driver_profiles.user_id (route param for /admin/drivers/:userId) */
  driverUserIdLookup?: Map<string, string>,
): AttentionException[] {
  const out: AttentionException[] = [];
  const warnDays = T.documentExpiryWarnDays;
  const now = new Date().toISOString();

  // Document expiry
  for (const d of documents) {
    if (!d.expires_at) continue;
    const days = daysUntil(d.expires_at);
    if (days > warnDays) continue;

    const orgName = orgLookup?.get(d.org_id);
    let subjectName = d.related_type;
    let route = "/control/compliance";
    let actionLabel = "Open compliance";

    if (d.related_type === "driver") {
      subjectName = driverNameLookup?.get(d.related_id) ?? "Driver";
      const userId = driverUserIdLookup?.get(d.related_id);
      // If we cannot resolve the auth user_id, fall back to the drivers list
      // rather than producing a route that yields a blank profile page.
      route = userId ? `/admin/drivers/${userId}` : "/control/drivers";
      actionLabel = "Open driver";
    } else if (d.related_type === "client") {
      route = `/control/clients/${d.related_id}`;
      actionLabel = "Open client";
      subjectName = "Client";
    } else if (d.related_type === "organisation" || d.related_type === "org") {
      route = `/super-admin/orgs/${d.related_id}`;
      actionLabel = "Open organisation";
      subjectName = "Organisation";
    }

    const expired = days < 0;
    out.push(exc({
      jobId: undefined,
      orgId: d.org_id,
      orgName,
      severity: expired ? "high" : days <= 7 ? "high" : "medium",
      category: "compliance",
      title: expired ? `Expired: ${d.document_type}` : `Expires in ${days}d: ${d.document_type}`,
      detail: `${subjectName} — ${d.document_type}${expired ? " (overdue)" : ""}`,
      createdAt: now,
      actionLabel,
      actionRoute: route,
    }, `doc-expiry:${d.id}`));
  }

  // Driver-level compliance gaps (active drivers only)
  for (const drv of drivers) {
    if (drv.archived_at || drv.is_active === false) continue;
    const orgName = orgLookup?.get(drv.org_id);
    const base = {
      orgId: drv.org_id,
      orgName,
      jobId: undefined,
      createdAt: now,
      actionLabel: "Open driver",
      actionRoute: `/admin/drivers/${drv.user_id}`,
    };
    const name = drv.full_name?.trim() || "Driver";

    if (!drv.licence_expiry) {
      out.push(exc({
        ...base, severity: "medium", category: "compliance",
        title: "Missing licence expiry",
        detail: `${name} — no licence expiry on file`,
      }, `licence-missing:${drv.user_id}`));
    } else {
      const days = daysUntil(drv.licence_expiry);
      if (days <= warnDays) {
        out.push(exc({
          ...base,
          severity: days < 0 ? "high" : days <= 7 ? "high" : "medium",
          category: "compliance",
          title: days < 0 ? "Driving licence expired" : `Licence expires in ${days}d`,
          detail: `${name} — licence ${days < 0 ? "overdue" : "renewal due"}`,
        }, `licence-expiry:${drv.user_id}`));
      }
    }

    if (!drv.right_to_work?.trim()) {
      out.push(exc({
        ...base, severity: "medium", category: "compliance",
        title: "Right to work not captured",
        detail: `${name} — RTW status missing`,
      }, `rtw-missing:${drv.user_id}`));
    }
    if (!drv.bank_captured) {
      out.push(exc({
        ...base, severity: "low", category: "compliance",
        title: "Bank details not captured",
        detail: `${name} — payout details missing`,
      }, `bank-missing:${drv.user_id}`));
    }
  }

  return out;
}

const SEV_ORDER: Record<ExceptionSeverity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

/* ── Billing exceptions (completed work that is not turning into cash) ── */

export interface BillingJobRow {
  id: string;
  org_id: string;
  external_job_number: string | null;
  vehicle_reg: string | null;
  status: string;
  completed_at: string | null;
  total_price: number | null;
  client_id: string | null;
}

/**
 * Completed jobs OLDER than the billing lookback that still have no price.
 * They are deliberately not listed one-by-one (that would flood the queue),
 * but they must not vanish either: unpriced work can never be invoiced or
 * counted in profit. One summary exception per org keeps them visible.
 * `rows` = completed jobs older than the lookback, already joined to pricing.
 */
export function deriveStaleUnpricedSummary(
  rows: Array<Pick<BillingJobRow, "org_id" | "completed_at" | "total_price">>,
  orgLookup?: Map<string, string>,
  nowMs: number = Date.now(),
): AttentionException[] {
  const byOrg = new Map<string, { count: number; oldest: string | null }>();
  for (const r of rows) {
    if (r.total_price != null && Number(r.total_price) > 0) continue;
    const cur = byOrg.get(r.org_id) ?? { count: 0, oldest: null };
    cur.count++;
    if (r.completed_at && (!cur.oldest || r.completed_at < cur.oldest)) cur.oldest = r.completed_at;
    byOrg.set(r.org_id, cur);
  }
  const out: AttentionException[] = [];
  for (const [orgId, { count, oldest }] of byOrg) {
    out.push(exc({
      severity: "medium",
      category: "billing",
      orgId,
      orgName: orgLookup?.get(orgId),
      title: `${count} older completed job${count === 1 ? "" : "s"} with no price`,
      detail: `${count} job${count === 1 ? " was" : "s were"} completed more than ${T.billingLookbackDays} days ago and still ${count === 1 ? "has" : "have"} no price, so ${count === 1 ? "it" : "they"} can't be invoiced or counted in profit. Price them, or confirm they were never chargeable.`,
      createdAt: oldest ?? new Date(nowMs).toISOString(),
      actionLabel: "Review completed jobs",
      actionRoute: "/jobs/completed",
    }, "stale-unpriced"));
  }
  return out;
}

/**
 * One exception per completed job, for the FIRST thing blocking its
 * invoice, in the order an admin has to fix them:
 *   1. no price      → cannot be invoiced at all          (high)
 *   2. no client     → invisible to Invoice Prep          (medium)
 *   3. not invoiced  → after unbilledWarnDays (medium), unbilledHighDays (high)
 * "Invoiced" uses the same definition as the duplicate-invoice guard
 * (findAlreadyInvoicedJobs): a non-voided invoice_items row or a
 * non-cancelled legacy invoices.job_id. A draft invoice counts as invoiced
 * here; drafts are chased from the invoice list, not per job.
 */
export function deriveBillingExceptions(
  jobs: BillingJobRow[],
  invoicedJobIds: Set<string>,
  orgLookup?: Map<string, string>,
  nowMs: number = Date.now(),
  /** Clients who invoice themselves: their jobs wait for the client's invoice, not ours. */
  selfBilledClientIds: ReadonlySet<string> = new Set(),
): AttentionException[] {
  const out: AttentionException[] = [];
  const lookbackFrom = nowMs - T.billingLookbackDays * 86_400_000;

  for (const job of jobs) {
    if (job.status !== "completed" && job.status !== "closed") continue;
    if (!job.completed_at) continue;
    const completedMs = new Date(job.completed_at).getTime();
    if (!Number.isFinite(completedMs) || completedMs < lookbackFrom) continue;
    if (invoicedJobIds.has(job.id)) continue;

    const ref = displayJobNumber(job.external_job_number, job.vehicle_reg);
    const base = {
      jobId: job.id,
      jobNumber: ref,
      orgId: job.org_id,
      orgName: orgLookup?.get(job.org_id),
      createdAt: job.completed_at,
      category: "billing" as const,
    };

    if (job.total_price == null || !(Number(job.total_price) > 0)) {
      out.push(exc({
        ...base, severity: "high",
        title: "Completed job has no price",
        detail: `${ref} was completed but has no agreed price, so it cannot be invoiced or counted in profit.`,
        actionLabel: "Set price", actionRoute: `/jobs/${job.id}`,
      }, "no-price"));
      continue;
    }

    if (!job.client_id) {
      out.push(exc({
        ...base, severity: "medium",
        title: "Completed job not linked to a client",
        detail: `${ref} has no client record, so Invoice Prep and client profitability cannot see it.`,
        actionLabel: "Link to client", actionRoute: "/control/clients/link-jobs",
      }, "no-client"));
      continue;
    }

    const days = Math.floor((nowMs - completedMs) / 86_400_000);
    if (selfBilledClientIds.has(job.client_id)) {
      // We never invoice these; only chase once the client's own invoice is overdue.
      if (days < T.unbilledHighDays) continue;
      out.push(exc({
        ...base, severity: "medium",
        title: "Waiting for the client's own invoice",
        detail: `${ref} (£${Number(job.total_price).toFixed(2)}) was completed ${days} days ago. This client invoices themselves and hasn't been recorded as paid yet — record their invoice when it arrives.`,
        actionLabel: "Record their invoice", actionRoute: `/control/invoice-prep?clientId=${job.client_id}`,
      }, "self-billed-awaiting"));
      continue;
    }
    if (days < T.unbilledWarnDays) continue;
    out.push(exc({
      ...base, severity: days >= T.unbilledHighDays ? "high" : "medium",
      title: "Completed job not invoiced",
      detail: `${ref} (£${Number(job.total_price).toFixed(2)}) was completed ${days} day${days === 1 ? "" : "s"} ago and is not on any invoice.`,
      actionLabel: "Invoice Prep", actionRoute: "/control/invoice-prep",
    }, "unbilled"));
  }
  return out;
}

/* ── MOT Compliance V2 alerts ──────────────────────────────────── */

export interface MotAlertRow {
  id: string;
  org_id: string;
  job_id: string;
  registration: string;
  kind: "cover_ending" | "decision" | "gate_would_block" | "collection_hold" | "delivery_during_hold";
  severity: ExceptionSeverity;
  threshold_days: number | null;
  deadline: string | null;
  reason_codes: string[] | null;
  dedupe_key: string;
  created_at: string;
  acknowledged_at: string | null;
  resolved_at: string | null;
  job_number?: string | null;
}

const MOT_ALERT_TITLE: Record<MotAlertRow["kind"], string> = {
  cover_ending: "MOT cover ending soon",
  decision: "MOT compliance needs attention",
  gate_would_block: "MOT check would block this job (monitoring mode)",
  collection_hold: "Vehicle collected without MOT clearance",
  delivery_during_hold: "Delivery recorded during an MOT hold",
};

function ukDay(value: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  const [y, m, d] = value.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

/**
 * Open, unacknowledged MOT alerts become Attention Center exceptions. The database deduplicates
 * and supersedes alerts; this only presents them. The ID is the alert's dedupe key, so an
 * acknowledgement survives refetches, and a superseding alert (new threshold or reasons) is new.
 */
export function deriveMotComplianceExceptions(alerts: MotAlertRow[], orgLookup?: Map<string, string>): AttentionException[] {
  return alerts
    .filter(a => !a.resolved_at && !a.acknowledged_at)
    .map(a => {
      const reg = a.registration;
      const deadline = ukDay(a.deadline);
      const reasons = (a.reason_codes ?? []).join(", ");
      const detail = a.kind === "cover_ending"
        ? `${reg}: MOT or exemption cover ends ${deadline ?? "soon"}${a.threshold_days ? ` (within ${a.threshold_days} day${a.threshold_days === 1 ? "" : "s"})` : ""}. Plan the movement before then or arrange an MOT.`
        : a.kind === "collection_hold"
          ? `${reg} was collected while MOT compliance did not allow movement. Contact the driver: the vehicle must not be driven until resolved.${reasons ? ` Reasons: ${reasons}.` : ""}`
          : a.kind === "delivery_during_hold"
            ? `${reg} was delivered while an MOT hold was active. Evidence has been kept; review before closing the job.`
            : `${reg}: ${reasons || "review required"}.`;
      return exc({
        severity: a.severity, category: "compliance", jobId: a.job_id, jobNumber: a.job_number ?? undefined,
        orgId: a.org_id, orgName: orgLookup?.get(a.org_id), title: MOT_ALERT_TITLE[a.kind] ?? "MOT compliance alert",
        detail, createdAt: a.created_at, actionLabel: "Open MOT details", actionRoute: `/jobs/${a.job_id}`,
      }, `mot:${a.dedupe_key}`);
    });
}

export function sortExceptions(exceptions: AttentionException[]): AttentionException[] {
  return [...exceptions].sort((a, b) =>
    SEV_ORDER[a.severity] - SEV_ORDER[b.severity] ||
    new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() ||
    a.category.localeCompare(b.category) ||
    (a.jobId ?? "").localeCompare(b.jobId ?? "") ||
    a.title.localeCompare(b.title)
  );
}
