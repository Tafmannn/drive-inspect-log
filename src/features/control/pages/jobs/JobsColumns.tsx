import { displayJobNumber } from "@/lib/displayJobNumber";
import { VehicleIdentity } from "@/components/ui-kit/VehicleIdentity";
import { badgePilotEnabled } from "@/lib/vehicleBadges";
/**
 * Column definitions for the Jobs dispatch table.
 * Extracted from ControlJobs to keep the page file slim.
 */
import type { CompactColumn } from "../../components/shared/CompactTable";
import type { JobControlRow } from "../../hooks/useControlJobsData";
import { UKPlate } from "@/components/UKPlate";
import { Button } from "@/components/ui/button";
import { dispatchStatus } from "@/features/jobs/selectors";
import { getWorkflowBrain } from "@/lib/workflowBrain";
import {
  Eye, UserPlus, ClipboardCheck, ReceiptPoundSterling as Receipt,
  AlertTriangle, Clock, ShieldCheck,
} from "lucide-react";
import {
  humanAge, isJobStale, isUnassigned, canReviewPod, canAddExpense,
} from "./jobsUtils";

// ─── Types for action callbacks ──────────────────────────────────────
export interface JobsColumnActions {
  onView: (row: JobControlRow) => void;
  onAssign: (row: JobControlRow) => void;
  onReviewPod: (row: JobControlRow) => void;
  onAddExpense: (row: JobControlRow) => void;
  /** When set (evidence queue), each row offers "Mark resolved". */
  onResolveEvidence?: (row: JobControlRow) => void;
  /** Row currently being resolved (disables its button). */
  resolvingId?: string | null;
}

// ─── Column factory ──────────────────────────────────────────────────
export function buildJobColumns(actions: JobsColumnActions): CompactColumn<JobControlRow>[] {
  return [
    // 1. Job reference
    {
      key: "ref",
      header: "Ref",
      className: "w-[100px]",
      render: (r) => (
        <span className="text-xs font-semibold text-foreground tabular-nums">
          {displayJobNumber(r.external_job_number)}
        </span>
      ),
    },
    // 2. Vehicle identity
    {
      key: "vehicle",
      header: "Vehicle",
      className: "w-[164px]",
      render: (r) => (
        <div className="flex flex-col gap-0.5">
          <UKPlate size="table" reg={r.vehicle_reg} />
          {(r.vehicle_make || r.vehicle_model) && (
            <div className="w-40 [&_p]:text-xs">
              <VehicleIdentity make={r.vehicle_make} model={r.vehicle_model} showBadge={badgePilotEnabled()} />
            </div>
          )}
        </div>
      ),
    },
    // 3. Client
    {
      key: "client",
      header: "Client",
      className: "w-[120px]",
      render: (r) => (
        <span className="text-xs text-foreground truncate block max-w-[120px]">
          {r.client_company || r.client_name || "—"}
        </span>
      ),
    },
    // 4. Driver assignment state
    {
      key: "driver",
      header: "Driver",
      className: "w-[120px]",
      render: (r) =>
        !isUnassigned(r) ? (
          <span className="text-xs text-foreground">{r.resolvedDriverName?.trim() || r.driver_name?.trim() || "Driver linked"}</span>
        ) : (
          <span className="inline-flex items-center gap-0.5 text-xs font-medium text-warning">
            <AlertTriangle className="h-3 w-3" />
            Unassigned
          </span>
        ),
    },
    // 5. Route context — pickup → delivery postcodes with cities
    {
      key: "route",
      header: "Route",
      render: (r) => (
        <div className="flex flex-col gap-0">
          <span className="text-xs text-foreground whitespace-nowrap">
            {r.pickup_postcode} → {r.delivery_postcode}
          </span>
          <span className="text-[10px] text-muted-foreground truncate">
            {[r.pickup_city, r.delivery_city].filter(Boolean).join(" → ")}
          </span>
        </div>
      ),
    },
    // 6. Canonical status + truthful secondary cues
    {
      key: "status",
      header: "Status",
      className: "w-[120px]",
      render: (r) => {
        const s = dispatchStatus(r);
        const stale = isJobStale(r);
        // Same workflow-health signal the mobile card shows.
        const brain = getWorkflowBrain({ job: r as never });
        const blocker = brain.blockers[0] ?? null;
        const risky = !!blocker || brain.riskLevel === "high" || brain.riskLevel === "medium";
        return (
          <div className="flex flex-col gap-0.5">
            <span
              data-status-tone={s.tone}
              className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase whitespace-nowrap w-fit"
            >
              {s.label}
            </span>
            {stale && (
              <span className="inline-flex items-center gap-0.5 text-[10px] text-warning font-medium">
                <Clock className="h-2.5 w-2.5" />
                Stale
              </span>
            )}
            {risky && (
              <span
                className={`text-[10px] font-medium ${blocker || brain.riskLevel === "high" ? "text-destructive" : "text-warning"}`}
                title={blocker ?? brain.warnings[0] ?? undefined}
              >
                {blocker ? "Blocked" : brain.riskLevel === "high" ? "Action needed" : "Heads up"}
              </span>
            )}
          </div>
        );
      },
    },
    // 7. Updated age
    {
      key: "age",
      header: "Updated",
      className: "w-[65px] text-right",
      render: (r) => (
        <span className="text-[11px] text-muted-foreground tabular-nums">
          {humanAge(r.updated_at)}
        </span>
      ),
    },
    // 8. Actions — contextual, not redundant
    {
      key: "actions",
      header: "",
      className: "w-px whitespace-nowrap text-right",
      render: (r) => (
        <div className="flex items-center justify-end gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-6 text-[10px] px-2"
            onClick={(e) => { e.stopPropagation(); actions.onView(r); }}
          >
            <Eye className="h-3 w-3 mr-0.5" /> View
          </Button>

          <Button
            variant="ghost"
            size="sm"
            className={`h-6 text-[10px] px-2 ${isUnassigned(r) ? "text-warning" : ""}`}
            onClick={(e) => { e.stopPropagation(); actions.onAssign(r); }}
          >
            <UserPlus className="h-3 w-3 mr-0.5" />
            {!isUnassigned(r) ? "Reassign" : "Assign"}
          </Button>

          {canReviewPod(r) && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 text-[10px] px-2 text-info"
              onClick={(e) => { e.stopPropagation(); actions.onReviewPod(r); }}
            >
              <ClipboardCheck className="h-3 w-3 mr-0.5" /> POD
            </Button>
          )}

          {actions.onResolveEvidence && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 text-[10px] px-2"
              disabled={actions.resolvingId === r.id}
              onClick={(e) => { e.stopPropagation(); actions.onResolveEvidence?.(r); }}
            >
              <ShieldCheck className="h-3 w-3 mr-0.5" />
              {actions.resolvingId === r.id ? "Removing…" : "Mark resolved"}
            </Button>
          )}

          {/* The evidence queue is for resolving evidence; Expense stays on every other view. */}
          {!actions.onResolveEvidence && canAddExpense(r) && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 text-[10px] px-2"
              onClick={(e) => { e.stopPropagation(); actions.onAddExpense(r); }}
            >
              <Receipt className="h-3 w-3 mr-0.5" /> Expense
            </Button>
          )}
        </div>
      ),
    },
  ];
}
