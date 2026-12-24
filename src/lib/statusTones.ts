// ─── Semantic status tones ───────────────────────────────────────────
// One application-wide answer to "what colour is this state?". Pure and
// display-only: it never changes a status value, transition or eligibility rule.
// Rules (docs/visual-refinement/STATUS_COLOUR_MAP.md):
//   success — positive / successfully completed
//   warning — genuinely needs attention (muted champagne amber)
//   danger  — failure, error, critical restriction (refined crimson)
//   info    — active process / informational (blue)
//   neutral — routine pending, inactive, unassigned, closed-without-fault
// "Pending" is NOT automatically a warning.

export type StatusTone = "success" | "warning" | "danger" | "info" | "neutral";

/**
 * Hex pairs for surfaces that cannot use CSS variables (printed POD, PDFs,
 * inline-style consumers). Light-theme values from the approved palette; the
 * success and warning text colours carry the minimal AA adjustment documented
 * in src/index.css. Every pair clears 4.5:1 (see the visual contract test).
 */
export const TONE_HEX: Record<StatusTone, { backgroundColor: string; color: string }> = {
  success: { backgroundColor: "#EAF7F0", color: "#066F50" },
  warning: { backgroundColor: "#FBF5E5", color: "#825B0D" },
  danger: { backgroundColor: "#FDF0F1", color: "#B42335" },
  info: { backgroundColor: "#EDF4FC", color: "#245DA8" },
  neutral: { backgroundColor: "#F0F3F7", color: "#596579" },
};

/** Theme-aware Tailwind classes (soft background, base text, family border). */
export const TONE_CLASS: Record<StatusTone, string> = {
  success: "bg-success-soft text-success border-success-border",
  warning: "bg-warning-soft text-warning border-warning-border",
  danger: "bg-danger-soft text-destructive border-destructive-border",
  info: "bg-info-soft text-info border-info-border",
  neutral: "bg-neutral-soft text-neutral border-neutral-border",
};

// ── Jobs (keys from JOB_STATUS in statusConfig.ts) ──
const JOB_TONE: Record<string, StatusTone> = {
  draft: "neutral",
  pending: "neutral",
  incomplete: "neutral",
  new: "neutral", // unassigned
  ready_for_pickup: "neutral", // unassigned, ready to allocate
  assigned: "info",
  pickup_in_progress: "info",
  pickup_complete: "info",
  in_transit: "info",
  delivery_in_progress: "info",
  delivery_complete: "success",
  pod_ready: "success",
  completed: "success",
  archived: "neutral",
  cancelled: "danger",
  aborted: "neutral", // closed without a movement; the label says so
  failed: "danger",
};
export function jobStatusTone(status: string | null | undefined): StatusTone {
  return (status && JOB_TONE[status]) || "neutral";
}

// ── MOT / vehicle compliance ──
export type MotState = "valid" | "exempt" | "expiring" | "expired" | "unverified" | "unknown";
const MOT_TONE: Record<MotState, StatusTone> = {
  valid: "success",
  exempt: "success",
  expiring: "warning",
  expired: "danger",
  unverified: "warning",
  unknown: "neutral",
};
export function motTone(state: MotState): StatusTone {
  return MOT_TONE[state];
}

// ── Evidence / photo / submission uploads ──
export type UploadState =
  | "queued" | "pending" | "uploading" | "submitting"
  | "retrying" | "failed" // failed = will retry automatically
  | "failed_needs_attention" | "needs_attention"
  | "synced" | "done";
const UPLOAD_TONE: Record<UploadState, StatusTone> = {
  queued: "info",
  pending: "info",
  uploading: "info",
  submitting: "info",
  retrying: "warning",
  failed: "warning",
  failed_needs_attention: "danger",
  needs_attention: "danger",
  synced: "success",
  done: "success",
};
export function uploadTone(state: UploadState): StatusTone {
  return UPLOAD_TONE[state];
}

// ── Expenses ──
export function expenseTone(status: string | null | undefined): StatusTone {
  if (status === "approved" || status === "reimbursed" || status === "paid") return "success";
  if (status === "rejected") return "danger";
  return "neutral"; // submitted / pending review is routine
}

// ── Invoices (display states from invoiceMath / portal invoiceStatus) ──
export function invoiceTone(status: string | null | undefined): StatusTone {
  switch (status) {
    case "paid": return "success";
    case "overdue": return "danger";
    case "due_today": return "warning";
    case "sent": return "info";
    default: return "neutral"; // draft, issued, due, cancelled, credit note
  }
}

// ── Abort workflow ──
export function abortTone(status: string | null | undefined): StatusTone {
  // A request awaiting a decision needs attention; every decided state is routine.
  if (status === "requested" || status === "pending" || status === "pending_review") return "warning";
  return "neutral";
}

// ── Driver pay / settlements (values rendered by driver-pay <Status>) ──
const SETTLEMENT_SUCCESS = new Set(["payable", "approved", "fully_paid", "paid", "settled", "locked", "verified"]);
const SETTLEMENT_DANGER = new Set(["superseded", "not_reimbursable", "overdue", "failed", "rejected"]);
export function settlementTone(value: string | null | undefined): StatusTone {
  if (!value) return "neutral";
  if (value.startsWith("held") || SETTLEMENT_DANGER.has(value)) return "danger";
  if (SETTLEMENT_SUCCESS.has(value)) return "success";
  return "neutral"; // draft, recorded, historical_revision, partially_paid, …
}
