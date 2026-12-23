/**
 * Admin Job Card — extends the Driver Job Card primitive with admin overlay.
 *
 * Adds:
 *   - Driver assignment state (name or "Unassigned" warning)
 *   - Stale cue
 *   - Admin actions: Assign/Reassign, POD
 *
 * Reuses the same visual contract: status-first header, route, alert, actions.
 */

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { VehicleIdentity } from "@/components/ui-kit/VehicleIdentity";
import { badgePilotEnabled } from "@/lib/vehicleBadges";
import { UKPlate } from "@/components/UKPlate";
import { StatusPill } from "@/components/ui-kit";
import { dispatchStatus } from "@/features/jobs/selectors";
import { getWorkflowBrain } from "@/lib/workflowBrain";
import { isJobStale, isUnassigned, canReviewPod, canAddExpense } from "@/features/control/pages/jobs/jobsUtils";
import {
  MapPin, UserPlus, Eye, ClipboardCheck, AlertTriangle, Clock, User, ReceiptPoundSterling as Receipt,
} from "lucide-react";

// ── Types ────────────────────────────────────────────────────────────

export interface AdminJobRow {
  id: string;
  external_job_number: string | null;
  vehicle_reg: string;
  vehicle_make?: string | null;
  vehicle_model?: string | null;
  vehicle_colour?: string | null;
  vehicle_year?: string | number | null;
  client_company?: string | null;
  client_name?: string | null;
  status: string;
  pickup_city: string;
  pickup_postcode: string;
  delivery_city: string;
  delivery_postcode: string;
  updated_at: string;
  job_date?: string | null;
  resolvedDriverName: string | null;
  driver_name?: string | null;
  has_pickup_inspection?: boolean;
  has_delivery_inspection?: boolean;
  driver_id: string | null;
}

export interface AdminJobCardProps {
  job: AdminJobRow;
  onView: (job: AdminJobRow) => void;
  onAssign: (job: AdminJobRow) => void;
  onPod?: (job: AdminJobRow) => void;
  /** Optional: add an expense against the job (shown when the job can take one). */
  onExpense?: (job: AdminJobRow) => void;
  /** Optional extra row under the actions, e.g. "Mark resolved" in the evidence queue. */
  footer?: React.ReactNode;
}

// ── Component ────────────────────────────────────────────────────────

export function AdminJobCard({ job, onView, onAssign, onPod, onExpense, footer }: AdminJobCardProps) {
  const statusStyle = dispatchStatus(job);
  const stale = isJobStale(job);
  const unassigned = isUnassigned(job);
  const showPod = canReviewPod(job);

  // Workflow brain (additive, optional). AdminJobRow is a subset of Job
  // — the brain only consults the fields that are present and treats
  // missing inspections/photos as "no extra evidence yet" (safe).
  const brain = getWorkflowBrain({ job });
  const brainBlocker = brain.blockers[0] ?? null;
  const brainWarning = brain.warnings[0] ?? null;
  const showRiskStrip =
    brain.riskLevel === "high" || brain.riskLevel === "medium" || !!brainBlocker;

  return (
    <Card
      className="job-surface rounded-[14px] p-0 border border-border overflow-hidden cursor-pointer active:bg-muted/50 transition-colors"
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("[data-job-footer]")) return;
        onView(job);
      }}
    >
      {/* ── HEADER: status + reg + ref ── */}
      <div className="flex items-center justify-between gap-1.5 px-3.5 pt-3.5 pb-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          <span
            style={statusStyle.label === "READY" ? undefined : { backgroundColor: statusStyle.backgroundColor, color: statusStyle.color }}
            className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${statusStyle.label === "READY" ? "job-ready" : ""}`}
          >
            {statusStyle.label === "READY" ? "Ready" : statusStyle.label}
          </span>
          <span className="text-xs font-medium text-muted-foreground [overflow-wrap:anywhere] tabular-nums">
            {job.external_job_number || job.id.slice(0, 8)}
          </span>
          {stale && (
            <span className="inline-flex items-center gap-0.5 text-xs text-warning font-medium shrink-0">
              <Clock className="size-3.5" /> Stale
            </span>
          )}
        </div>
        <UKPlate size="compact" reg={job.vehicle_reg} />
      </div>

      {badgePilotEnabled() && (job.vehicle_make || job.vehicle_model) && (
        <div className="min-w-0 px-3.5 pb-2">
          <VehicleIdentity
            make={job.vehicle_make}
            model={job.vehicle_model}
            colour={job.vehicle_colour}
            year={job.vehicle_year}
            client={job.client_company || job.client_name}
            showBadge
          />
        </div>
      )}

      {/* ── DRIVER OVERLAY ── */}
      <div className="px-3.5 pb-1.5">
        {unassigned ? (
          <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-warning">
            <AlertTriangle className="size-[15px]" /> Unassigned
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-foreground">
            <User className="size-[15px] text-muted-foreground" /> {job.resolvedDriverName?.trim() || job.driver_name?.trim() || "Driver linked"}
          </span>
        )}
      </div>

      {/* ── ROUTE ── */}
      <div className="px-3.5 pb-1.5">
        <div className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
          <MapPin className="size-[15px] shrink-0" />
          <span className="[overflow-wrap:anywhere]">
            {job.pickup_city || job.pickup_postcode} → {job.delivery_city || job.delivery_postcode}
          </span>
        </div>
      </div>

      {/* ── BRAIN STRIP (mini health pill + first blocker / warning) ── */}
      {(showRiskStrip || brainWarning) && (
        <div className="px-3.5 pb-1.5 flex items-center gap-1.5 flex-wrap">
          {showRiskStrip && (
            <StatusPill
              tone={brainBlocker || brain.riskLevel === "high" ? "danger" : "warning"}
              aria-label={`Risk ${brain.riskLevel}`}
            >
              {brainBlocker ? "Blocked" : brain.riskLevel === "high" ? "Action needed" : "Heads up"}
            </StatusPill>
          )}
          {(brainBlocker || brainWarning) && (
            <span className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">
              {brainBlocker || brainWarning}
            </span>
          )}
        </div>
      )}

      {/* ── ACTIONS ── */}
      <div className="job-actions px-3.5 pb-3.5 pt-2 flex flex-wrap items-center gap-2">
        {/* Primary: View */}
        <Button
          size="sm"
          className="job-action flex-1 basis-20 px-2"
          onClick={(e) => { e.stopPropagation(); onView(job); }}
        >
          <Eye className="size-4" /> View
        </Button>

        {/* Secondary: Assign */}
        <Button
          variant="outline"
          size="sm"
          className="job-action job-secondary flex-1 basis-24 px-2"
          onClick={(e) => { e.stopPropagation(); onAssign(job); }}
        >
          <UserPlus className="size-4" />
          {unassigned ? "Assign" : "Reassign"}
        </Button>

        {/* Secondary: POD */}
        {showPod && onPod && (
          <Button
            variant="outline"
            size="sm"
            className="job-action job-secondary px-2"
            onClick={(e) => { e.stopPropagation(); onPod(job); }}
          >
            <ClipboardCheck className="size-4" /> POD
          </Button>
        )}

        {/* Secondary: Expense */}
        {onExpense && canAddExpense(job) && (
          <Button
            variant="outline"
            size="sm"
            className="job-action job-secondary w-11 px-0"
            aria-label="Add expense"
            onClick={(e) => { e.stopPropagation(); onExpense(job); }}
          >
            <Receipt className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
      {footer && (
        <div data-job-footer className="px-3.5 pb-3 -mt-1">
          {footer}
        </div>
      )}
    </Card>
  );
}
