import { TONE_HEX, jobStatusTone, type StatusTone } from "./statusTones";

// ─── Central Job Status Constants ────────────────────────────────────

export const JOB_STATUS = {
  DRAFT: "draft",
  PENDING: "pending",
  INCOMPLETE: "incomplete",
  NEW: "new",
  READY_FOR_PICKUP: "ready_for_pickup",
  ASSIGNED: "assigned",
  PICKUP_IN_PROGRESS: "pickup_in_progress",
  PICKUP_COMPLETE: "pickup_complete",
  IN_TRANSIT: "in_transit",
  DELIVERY_IN_PROGRESS: "delivery_in_progress",
  DELIVERY_COMPLETE: "delivery_complete",
  POD_READY: "pod_ready",
  COMPLETED: "completed",
  CANCELLED: "cancelled",
  /** Collection could not go ahead; confirmed by an admin (see src/features/abort). Terminal, not a cancellation. */
  ABORTED: "aborted",
  FAILED: "failed",
  ARCHIVED: "archived",
} as const;

export type JobStatusValue = (typeof JOB_STATUS)[keyof typeof JOB_STATUS];

// Helper groupings
export const ACTIVE_STATUSES: JobStatusValue[] = [
  JOB_STATUS.ASSIGNED,
  JOB_STATUS.READY_FOR_PICKUP,
  JOB_STATUS.PICKUP_IN_PROGRESS,
  JOB_STATUS.PICKUP_COMPLETE,
  JOB_STATUS.IN_TRANSIT,
  JOB_STATUS.DELIVERY_IN_PROGRESS,
];

export const PENDING_STATUSES: JobStatusValue[] = [
  JOB_STATUS.POD_READY,
  JOB_STATUS.DELIVERY_COMPLETE,
];

export const TERMINAL_STATUSES: JobStatusValue[] = [
  JOB_STATUS.COMPLETED,
  JOB_STATUS.FAILED,
  JOB_STATUS.ARCHIVED,
];

/**
 * Statuses where the job is over operationally but the movement did NOT happen.
 * Deliberately kept out of TERMINAL_STATUSES, which many finance and evidence views read as
 * "the movement finished": an aborted job is not a completed delivery, has no POD, and is
 * billed only through an approved Abort claim (src/features/abort).
 */
export const NON_MOVEMENT_CLOSED_STATUSES: JobStatusValue[] = [
  JOB_STATUS.CANCELLED,
  JOB_STATUS.ABORTED,
];

export function isNonMovement(status: string): boolean {
  return status === JOB_STATUS.CANCELLED || status === JOB_STATUS.ABORTED;
}

/**
 * What the customer pays, for lists and exports. The booking quote itself is never changed.
 * Cancelled is £0. Aborted is the approved Abort fee, or null until one is approved: load it with
 * `withAbortFees` (src/features/abort/api/abortApi.ts). Never fall back to the quote for an aborted job.
 */
export function customerCharge(job: { status: string; total_price?: number | null; abort_fee?: number | null }): number | null {
  if (job.status === JOB_STATUS.CANCELLED) return 0;
  if (job.status === JOB_STATUS.ABORTED) return job.abort_fee ?? null;
  return job.total_price ?? null;
}

/** True when the driver has nothing left to do on the job and it is not live work. */
export function isOperationallyClosed(status: string | null | undefined): boolean {
  if (!status) return false;
  return (
    (TERMINAL_STATUSES as string[]).includes(status) ||
    (NON_MOVEMENT_CLOSED_STATUSES as string[]).includes(status)
  );
}

// ─── Status Display ──────────────────────────────────────────────────

export interface StatusConfig {
  label: string;
  color: string;
}

export interface StatusStyle {
  backgroundColor: string;
  color: string;
  label: string;
  /** Semantic tone; render on screen with data-status-tone={tone}. */
  tone: StatusTone;
}

// Badge colours come from the application-wide tone map (src/lib/statusTones.ts,
// docs/visual-refinement/STATUS_COLOUR_MAP.md): unassigned = neutral, assigned and
// in progress = info blue, completed = success green, aborted = neutral,
// cancelled/failed = crimson. Status KEYS and LABELS are unchanged and the label is
// always shown, so colour is never the only indicator. backgroundColor/color stay
// hex (light palette) for print/PDF consumers; on-screen badges use `tone` via the
// `data-status-tone` attribute so they follow the active theme.
const STATUS_LABEL: Record<string, string> = {
  [JOB_STATUS.NEW]:                    'NEW',
  [JOB_STATUS.DRAFT]:                  'DRAFT',
  [JOB_STATUS.INCOMPLETE]:             'INCOMPLETE',
  [JOB_STATUS.READY_FOR_PICKUP]:       'READY',
  [JOB_STATUS.ASSIGNED]:               'ASSIGNED',
  [JOB_STATUS.PICKUP_IN_PROGRESS]:     'IN PROGRESS',
  [JOB_STATUS.PICKUP_COMPLETE]:        'IN PROGRESS',
  [JOB_STATUS.IN_TRANSIT]:             'IN PROGRESS',
  [JOB_STATUS.DELIVERY_IN_PROGRESS]:   'IN PROGRESS',
  [JOB_STATUS.DELIVERY_COMPLETE]:      'COMPLETED',
  [JOB_STATUS.POD_READY]:              'COMPLETED',
  [JOB_STATUS.COMPLETED]:              'COMPLETED',
  [JOB_STATUS.CANCELLED]:              'CANCELLED',
  [JOB_STATUS.ABORTED]:                'ABORTED',
};

function styleFor(status: string, label: string): StatusStyle {
  const tone = jobStatusTone(status);
  return { ...TONE_HEX[tone], tone, label };
}

const STATUS_MAP: Record<string, StatusStyle> = Object.fromEntries(
  Object.entries(STATUS_LABEL).map(([status, label]) => [status, styleFor(status, label)]),
);


export function getStatusStyle(status: string): StatusStyle {
  // Unlabelled keys (failed, archived, pending, unknown) still take their tone.
  return STATUS_MAP[status] ?? styleFor(status, status.toUpperCase());
}

// Legacy compat
export function getStatusConfig(status: string): StatusConfig {
  const s = getStatusStyle(status);
  return { label: s.label, color: 'secondary' };
}

export function getStatusBadgeClasses(_status: string): string {
  return '';
}

// ─── Validation ──────────────────────────────────────────────────────

export function assertValidStatus(status: string): asserts status is JobStatusValue {
  if (!Object.values(JOB_STATUS).includes(status as JobStatusValue)) {
    throw new Error(`Invalid job status: ${status}`);
  }
}

// ─── Admin Status Transitions ────────────────────────────────────────
// Maps current status → allowed target statuses for admin override.

export const ADMIN_ALLOWED_TRANSITIONS: Record<string, JobStatusValue[]> = {
  [JOB_STATUS.DRAFT]:                  [JOB_STATUS.READY_FOR_PICKUP, JOB_STATUS.CANCELLED],
  [JOB_STATUS.NEW]:                    [JOB_STATUS.READY_FOR_PICKUP, JOB_STATUS.ASSIGNED, JOB_STATUS.CANCELLED],
  [JOB_STATUS.INCOMPLETE]:             [JOB_STATUS.READY_FOR_PICKUP, JOB_STATUS.CANCELLED],
  [JOB_STATUS.READY_FOR_PICKUP]:       [JOB_STATUS.ASSIGNED, JOB_STATUS.CANCELLED],
  [JOB_STATUS.ASSIGNED]:               [JOB_STATUS.READY_FOR_PICKUP, JOB_STATUS.PICKUP_IN_PROGRESS, JOB_STATUS.CANCELLED],
  [JOB_STATUS.PICKUP_IN_PROGRESS]:     [JOB_STATUS.PICKUP_COMPLETE, JOB_STATUS.CANCELLED],
  [JOB_STATUS.PICKUP_COMPLETE]:        [JOB_STATUS.IN_TRANSIT, JOB_STATUS.DELIVERY_IN_PROGRESS],
  [JOB_STATUS.IN_TRANSIT]:             [JOB_STATUS.DELIVERY_IN_PROGRESS],
  [JOB_STATUS.DELIVERY_IN_PROGRESS]:   [JOB_STATUS.DELIVERY_COMPLETE, JOB_STATUS.POD_READY],
  [JOB_STATUS.DELIVERY_COMPLETE]:      [JOB_STATUS.POD_READY, JOB_STATUS.COMPLETED],
  [JOB_STATUS.POD_READY]:              [JOB_STATUS.COMPLETED],
  [JOB_STATUS.COMPLETED]:              [JOB_STATUS.READY_FOR_PICKUP], // Re-open
  [JOB_STATUS.CANCELLED]:              [JOB_STATUS.READY_FOR_PICKUP], // Re-open
  // Aborted can only be reopened (reopen_job closes the Abort's claim). Nothing transitions
  // INTO aborted here: that is the Abort Job dialog, which records the confirming name.
  [JOB_STATUS.ABORTED]:                [JOB_STATUS.READY_FOR_PICKUP], // Re-open
  [JOB_STATUS.FAILED]:                 [JOB_STATUS.READY_FOR_PICKUP],
  [JOB_STATUS.PENDING]:                [JOB_STATUS.READY_FOR_PICKUP, JOB_STATUS.CANCELLED],
};
