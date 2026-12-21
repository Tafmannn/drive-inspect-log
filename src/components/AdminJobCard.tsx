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
      className="p-0 border border-border overflow-hidden cursor-pointer active:bg-muted/50 transition-colors"
      onClick={() => onView(job)}
    >
      {/* ── HEADER: status + reg + ref ── */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-3 pb-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <span
            style={{ backgroundColor: statusStyle.backgroundColor, color: statusStyle.color }}
            className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase leading-none shrink-0"
          >
            {statusStyle.label}
          </span>
          <span className="text-[10px] font-medium text-muted-foreground truncate tabular-nums">
            {job.external_job_number || job.id.slice(0, 8)}
          </span>
          {stale && (
            <span className="inline-flex items-center gap-0.5 text-[9px] text-warning font-medium shrink-0">
              <Clock className="h-2.5 w-2.5" /> Stale
            </span>
          )}
        </div>
        <UKPlate size="compact" reg={job.vehicle_reg} />
      </div>

      {badgePilotEnabled() && (job.vehicle_make || job.vehicle_model) && (
        <div className="min-w-0 px-3 pb-2">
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
      <div className="px-3 pb-1.5">
        {unassigned ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-warning">
            <AlertTriangle className="h-3 w-3" /> Unassigned
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-[11px] text-foreground">
            <User className="h-3 w-3 text-muted-foreground" /> {job.resolvedDriverName?.trim() || job.driver_name?.trim() || "Driver linked"}
          </span>
        )}
      </div>

      {/* ── ROUTE ── */}
      <div className="px-3 pb-1.5">
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <MapPin className="h-3 w-3 shrink-0" />
          <span className="truncate">
            {job.pickup_city || job.pickup_postcode} → {job.delivery_city || job.delivery_postcode}
          </span>
        </div>
      </div>

      {/* ── BRAIN STRIP (mini health pill + first blocker / warning) ── */}
      {(showRiskStrip || brainWarning) && (
        <div className="px-3 pb-1.5 flex items-center gap-1.5 flex-wrap">
          {showRiskStrip && (
            <StatusPill
              tone={brainBlocker || brain.riskLevel === "high" ? "danger" : "warning"}
              aria-label={`Risk ${brain.riskLevel}`}
            >
              {brainBlocker ? "Blocked" : brain.riskLevel === "high" ? "Action needed" : "Heads up"}
            </StatusPill>
          )}
          {(brainBlocker || brainWarning) && (
            <span className="text-[11px] text-muted-foreground truncate">
              {brainBlocker || brainWarning}
            </span>
          )}
        </div>
      )}

      {/* ── ACTIONS ── */}
      <div className="px-3 pb-3 pt-1 flex items-center gap-1.5">
        {/* Primary: View */}
        <Button
          size="sm"
          className="flex-1 min-w-0 min-h-[40px] px-2.5 text-xs"
          onClick={(e) => { e.stopPropagation(); onView(job); }}
        >
          <Eye className="h-3.5 w-3.5 mr-1" /> View
        </Button>

        {/* Secondary: Assign */}
        <Button
          variant={unassigned ? "default" : "outline"}
          size="sm"
          className={`min-h-[40px] px-2.5 text-xs ${unassigned ? "bg-warning hover:bg-warning/90 text-warning-foreground" : ""}`}
          onClick={(e) => { e.stopPropagation(); onAssign(job); }}
        >
          <UserPlus className="h-3.5 w-3.5 mr-1" />
          {unassigned ? "Assign" : "Reassign"}
        </Button>

        {/* Secondary: POD */}
        {showPod && onPod && (
          <Button
            variant="outline"
            size="sm"
            className="min-h-[40px] px-2.5 text-xs"
            onClick={(e) => { e.stopPropagation(); onPod(job); }}
          >
            <ClipboardCheck className="h-3.5 w-3.5 mr-1" /> POD
          </Button>
        )}

        {/* Secondary: Expense */}
        {onExpense && canAddExpense(job) && (
          <Button
            variant="outline"
            size="sm"
            className="min-h-[40px] min-w-[40px] px-2.5 text-xs"
            aria-label="Add expense"
            onClick={(e) => { e.stopPropagation(); onExpense(job); }}
          >
            <Receipt className="h-3.5 w-3.5" />
          </Button>
        )}
      </div>
      {footer && (
        <div className="px-3 pb-3 -mt-1" onClick={(e) => e.stopPropagation()}>
          {footer}
        </div>
      )}
    </Card>
  );
}
