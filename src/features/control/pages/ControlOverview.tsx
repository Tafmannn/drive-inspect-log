import { displayJobNumber } from "@/lib/displayJobNumber";
import { useEvidenceAckRealtime } from "@/hooks/useEvidenceAckRealtime";
import { MobilePlan } from "../components/MobilePlan";
import { ListLoadError } from "@/components/ListLoadError";
/**
 * Admin Control Centre — /control (index route)
 * Organisation-level dispatch summary and operational control surface.
 * Reuses Jobs dispatch helpers for semantic alignment.
 */
import { useState, useMemo, useCallback, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { kickCustomerNotifications } from "@/lib/customerNotifyApi";
import { ControlShell, ControlHeader, ControlSection } from "../components/shared/ControlShell";
import { KpiStrip } from "../components/shared/KpiStrip";
import { overviewStatus, STATUS_TONE_CLASS } from "../overviewStatus";
import { exceptionsTile } from "@/features/attention/escalation";
import { QuickActionsBar } from "../components/shared/QuickActionsBar";
import { CompactTable, type CompactColumn } from "../components/shared/CompactTable";
import {
  useAdminKpis,
  useDispatchBoard,
  useUnassignedQueue,
  usePodReviewQueue,
  useRecentCompleted,
  type DispatchBoardRow,
} from "../hooks/useAdminControlData";
import { AssignDriverModal } from "../components/AssignDriverModal";
import { DesktopOverview } from "../desktop/DesktopOverview";
import { useIsDesktop } from "../hooks/useIsDesktop";
import { useAttentionData } from "@/features/attention/hooks/useAttentionData";
import { AttentionQueue } from "@/features/attention/components/AttentionQueue";
import { Button } from "@/components/ui/button";
import { UKPlate } from "@/components/UKPlate";
import { getStatusStyle } from "@/lib/statusConfig";
import { humanAge, isJobStale, canReviewPod } from "./jobs/jobsUtils";
import {
  Truck, AlertTriangle, ClipboardCheck, CheckCircle, UserX, Send, Clock,
  Eye, UserPlus, FileText, ReceiptPoundSterling as Receipt, RefreshCw, ChevronDown, ChevronUp,
} from "lucide-react";
import type { AttentionFiltersState } from "@/features/attention/types/exceptionTypes";

const DEFAULT_FILTERS: AttentionFiltersState = {
  severity: "all", category: "all", orgId: "all", dateFrom: "", dateTo: "",
};

// ─── Shared mini-column builders for dispatch tables ─────────────────

type RowActions = {
  onView: (r: DispatchBoardRow) => void;
  onAssign: (r: DispatchBoardRow) => void;
  onPod: (r: DispatchBoardRow) => void;
  onExpense: (r: DispatchBoardRow) => void;
};

function refCol(): CompactColumn<DispatchBoardRow> {
  return {
    key: "ref",
    header: "Ref",
    className: "w-[90px]",
    render: (r) => (
      <span className="text-xs font-semibold text-foreground tabular-nums">
        {displayJobNumber(r.external_job_number)}
      </span>
    ),
  };
}

function vehicleCol(): CompactColumn<DispatchBoardRow> {
  return {
    key: "vehicle",
    header: "Vehicle",
    className: "w-[120px]",
    render: (r) => (
      <div className="flex flex-col gap-0.5">
        <UKPlate size="table" reg={r.vehicle_reg} />
        <span className="text-[10px] text-muted-foreground truncate">
          {[r.vehicle_make, r.vehicle_model].filter(Boolean).join(" ")}
        </span>
      </div>
    ),
  };
}

function driverCol(): CompactColumn<DispatchBoardRow> {
  return {
    key: "driver",
    header: "Driver",
    className: "w-[110px]",
    render: (r) =>
      r.resolvedDriverName ? (
        <span className="text-xs text-foreground">{r.resolvedDriverName}</span>
      ) : (
        <span className="inline-flex items-center gap-0.5 text-xs font-medium text-warning">
          <AlertTriangle className="h-3 w-3" />
          Unassigned
        </span>
      ),
  };
}

function routeCol(): CompactColumn<DispatchBoardRow> {
  return {
    key: "route",
    header: "Route",
    render: (r) => (
      <div className="flex flex-col">
        <span className="text-xs text-foreground whitespace-nowrap">
          {r.pickup_postcode} → {r.delivery_postcode}
        </span>
        <span className="text-[10px] text-muted-foreground truncate">
          {[r.pickup_city, r.delivery_city].filter(Boolean).join(" → ")}
        </span>
      </div>
    ),
  };
}

function statusCol(): CompactColumn<DispatchBoardRow> {
  return {
    key: "status",
    header: "Status",
    className: "w-[110px]",
    render: (r) => {
      const s = getStatusStyle(r.status);
      const stale = isJobStale(r);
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
        </div>
      );
    },
  };
}

function ageCol(): CompactColumn<DispatchBoardRow> {
  return {
    key: "age",
    header: "Updated",
    className: "w-[60px] text-right",
    render: (r) => (
      <span className="text-[11px] text-muted-foreground tabular-nums">{humanAge(r.updated_at)}</span>
    ),
  };
}

function actionsCol(acts: RowActions): CompactColumn<DispatchBoardRow> {
  return {
    key: "actions",
    header: "",
    className: "w-[140px] text-right",
    render: (r) => (
      <div className="flex items-center justify-end gap-1">
        <Button variant="ghost" size="sm" className="h-6 text-[10px] px-2"
          onClick={(e) => { e.stopPropagation(); acts.onView(r); }}>
          <Eye className="h-3 w-3 mr-0.5" /> View
        </Button>
        {!r.resolvedDriverName && (
          <Button variant="ghost" size="sm" className="h-6 text-[10px] px-2 text-warning"
            onClick={(e) => { e.stopPropagation(); acts.onAssign(r); }}>
            <UserPlus className="h-3 w-3 mr-0.5" /> Assign
          </Button>
        )}
        {r.resolvedDriverName && (
          <Button variant="ghost" size="sm" className="h-6 text-[10px] px-2"
            onClick={(e) => { e.stopPropagation(); acts.onAssign(r); }}>
            <UserPlus className="h-3 w-3 mr-0.5" /> Reassign
          </Button>
        )}
        {canReviewPod(r) && (
          <Button variant="ghost" size="sm" className="h-6 text-[10px] px-2 text-info"
            onClick={(e) => { e.stopPropagation(); acts.onPod(r); }}>
            <ClipboardCheck className="h-3 w-3 mr-0.5" /> POD
          </Button>
        )}
      </div>
    ),
  };
}

// ─── Main component ──────────────────────────────────────────────────

export function ControlOverview() {
  useEvidenceAckRealtime();
  const isDesktop = useIsDesktop();

  // Safety net for customer status emails: send anything still queued
  // (e.g. a submit whose nudge was lost). Throttled inside the helper.
  useEffect(() => {
    kickCustomerNotifications();
  }, []);

  return isDesktop ? <DesktopOverview /> : <TouchOverview />;
}

/** Phones and small tablets. */
function TouchOverview() {
  const navigate = useNavigate();
  const { data: kpis, isLoading: kpisLoading, isError: kpisError, refetch: refetchKpis } = useAdminKpis();
  const { data: dispatch, isLoading: dispatchLoading, isError: dispatchError, refetch: refreshDispatch } = useDispatchBoard();
  const { data: unassigned, isLoading: unassignedLoading, isError: unassignedError, refetch: refreshUnassigned } = useUnassignedQueue();
  const { data: podQueue, isLoading: podLoading, isError: podError, refetch: refreshPods } = usePodReviewQueue();
  const { data: completed, isLoading: completedLoading, isError: completedError, refetch: refreshCompleted } = useRecentCompleted();
  const [filters] = useState<AttentionFiltersState>(DEFAULT_FILTERS);
  const { data: attentionData, isLoading: attentionLoading, isError: attentionError, isFetching, refetch } = useAttentionData({ scope: "org", filters });
  const [showAll, setShowAll] = useState(false);
  const [showAcknowledged, setShowAcknowledged] = useState(false);
  const [assignTarget, setAssignTarget] = useState<{ jobId: string; jobRef: string; driverId: string | null } | null>(null);

  const incomplete = attentionError || !!attentionData?.incomplete;
  const exceptions = attentionData?.exceptions ?? [];
  const attentionDescription = `${exceptions.length} active exception${exceptions.length === 1 ? "" : "s"}`;
  const exceptionsKpi = exceptionsTile(exceptions.map((e) => e.severity));

  // Stable action callbacks shared by all dispatch tables
  const rowActions: RowActions = useMemo(() => ({
    onView: (r) => navigate(`/jobs/${r.id}?from=/control`),
    onAssign: (r) => setAssignTarget({
      jobId: r.id,
      jobRef: displayJobNumber(r.external_job_number),
      driverId: r.driver_id ?? null,
    }),
    onPod: (r) => navigate(`/jobs/${r.id}/pod?from=/control`),
    onExpense: (r) => navigate(`/expenses/new?jobId=${r.id}&from=/control`),
  }), [navigate]);

  // ─── Columns ──────────────────────────────────────────────────────
  const dispatchColumns = useMemo<CompactColumn<DispatchBoardRow>[]>(
    () => [refCol(), vehicleCol(), driverCol(), routeCol(), statusCol(), ageCol(), actionsCol(rowActions)],
    [rowActions]
  );

  const unassignedColumns = useMemo<CompactColumn<DispatchBoardRow>[]>(
    () => [refCol(), vehicleCol(), routeCol(), statusCol(), ageCol(), actionsCol(rowActions)],
    [rowActions]
  );

  const podColumns = useMemo<CompactColumn<DispatchBoardRow>[]>(
    () => [refCol(), vehicleCol(), driverCol(), routeCol(), ageCol(), actionsCol(rowActions)],
    [rowActions]
  );

  const completedColumns = useMemo<CompactColumn<DispatchBoardRow>[]>(
    () => [refCol(), vehicleCol(), driverCol(), routeCol(), ageCol()],
    []
  );

  // ─── KPIs (each tile routes to its filtered queue) ───────────────
  const scrollToAttention = useCallback(() => {
    document.getElementById("attention-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  const kpiItems = [
    { label: "Awaiting collection", value: kpis?.readyToDispatch, icon: Send, variant: "info" as const, loading: kpisLoading, href: "/control/jobs?view=ready" },
    { label: "In progress", value: kpis?.inTransit, icon: Truck, variant: "info" as const, loading: kpisLoading, href: "/control/jobs?view=moving" },
    { label: "Exceptions", value: incomplete ? "—" : exceptionsKpi.value, icon: AlertTriangle, variant: exceptionsKpi.variant, loading: attentionLoading, onClick: scrollToAttention, ariaLabel: incomplete ? "Exceptions unavailable" : `Exceptions: ${exceptionsKpi.value}. Jump to attention queue.` },
    { label: "POD Review", value: kpis?.podReview, icon: ClipboardCheck, variant: "default" as const, loading: kpisLoading, href: "/control/pod-review" },
    { label: "Completed Today", value: kpis?.completedToday, icon: CheckCircle, variant: "success" as const, loading: kpisLoading, href: "/control/jobs?view=today" },
    { label: "Unassigned", value: kpis?.unassigned, icon: UserX, variant: "default" as const, loading: kpisLoading, href: "/control/jobs?view=unassigned" },
    { label: "Stale (>24h)", value: kpis?.stale, icon: Clock, variant: kpis?.stale ? "warning" as const : "default" as const, loading: kpisLoading, href: "/control/jobs?view=stale" },
  ];

  const quickActions = [
    { label: "New Job", icon: FileText, onClick: () => navigate("/jobs/new?from=/control") },
    { label: "View All Jobs", icon: Eye, onClick: () => navigate("/control/jobs") },
    { label: "Drivers", icon: UserPlus, onClick: () => navigate("/control/drivers") },
    { label: "Expenses", icon: Receipt, onClick: () => navigate("/control/finance") },
  ];

  // ─── Live status chip ────────────────────────────────────────────
  const chip = overviewStatus({
    loading: attentionLoading,
    error: incomplete,
    severities: exceptions.map((e) => e.severity),
  });
  const statusChip = { label: chip.label, className: STATUS_TONE_CLASS[chip.tone] };

  return (
    <ControlShell>
      <ControlHeader
        title="Command Center"
        subtitle="Organisation dispatch & operational control"
        actions={
          <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${statusChip.className}`}
            aria-live="polite"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-current" />
            {statusChip.label}
          </span>
        }
      />

      {import.meta.env.VITE_MOBILE_PLANNING === "true" && (
        <MobilePlan
          exceptions={exceptions}
          pods={podQueue ?? []}
          podTotal={kpis?.podReview ?? podQueue?.length ?? 0}
          incomplete={incomplete || !attentionData || podError || !podQueue || kpisError || !kpis}
          refresh={() => { void refetch(); void refreshPods(); void refetchKpis(); }}
          assign={job => setAssignTarget({ jobId: job.id, jobRef: job.ref, driverId: job.driverId })}
        />
      )}

      {/* A. KPI Strip — responsive 2 / 3 / 6 col */}
      <KpiStrip items={kpiItems} />
      {kpisError && <ListLoadError noun="dashboard totals" onRetry={refetchKpis} />}

      {/* B. Quick Actions — sticky horizontal scroll on mobile */}
      <QuickActionsBar actions={quickActions} sticky />

      {/* C. Attention Queue */}
      <div id="attention-section" className="scroll-mt-20">
      <ControlSection
        title="Attention Required"
        description={incomplete ? "Alerts unavailable" : attentionDescription}
        actions={
          <Button
            variant="ghost" size="sm" className="min-h-11 text-xs gap-1"
            onClick={() => refetch()} disabled={isFetching}
          >
            <RefreshCw className={`h-3 w-3 ${isFetching ? "animate-spin" : ""}`} /> Refresh
          </Button>
        }
      >
        {incomplete && !attentionError && <p role="status" className="mb-2 text-sm">Some alerts could not be checked. Refresh to retry.</p>}
        {attentionError ? <ListLoadError noun="exceptions" onRetry={refetch} /> : (!incomplete || exceptions.length > 0) && (
          <AttentionQueue
            exceptions={showAll ? exceptions : exceptions.slice(0, 10)}
            showOrg={false}
            loading={attentionLoading}
          />
        )}
        {!attentionError && exceptions.length > 10 && (
          <Button variant="outline" className="min-h-11 w-full" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
            {showAll ? "Show first 10" : `Show all ${exceptions.length} exceptions`}
          </Button>
        )}
        {(attentionData?.acknowledgedCount ?? 0) > 0 && (
          <div className="mt-3 border-t pt-3">
            <Button
              variant="ghost" size="sm" className="text-xs text-muted-foreground h-7"
              onClick={() => setShowAcknowledged(!showAcknowledged)}
            >
              {showAcknowledged ? <ChevronUp className="w-3 h-3 mr-1" /> : <ChevronDown className="w-3 h-3 mr-1" />}
              {attentionData?.acknowledgedCount} acknowledged
            </Button>
            {showAcknowledged && (
              <div className="opacity-60 mt-2">
                <AttentionQueue
                  exceptions={attentionData?.acknowledgedExceptions ?? []}
                  showOrg={false} loading={false} acknowledged
                />
              </div>
            )}
          </div>
        )}
      </ControlSection>
      </div>

      {/* D. Unassigned Queue — highest dispatch priority */}
      {unassignedError ? <ListLoadError noun="unassigned jobs" onRetry={refreshUnassigned} /> : (unassigned?.length ?? 0) > 0 && (
        <ControlSection
          title="Needs Assignment"
          description="Oldest unassigned jobs first"
          flush
          actions={
            <Button variant="ghost" size="sm" className="min-h-11 text-xs gap-1"
              onClick={() => navigate("/control/jobs?view=unassigned")}>
              View all <Eye className="h-3 w-3" />
            </Button>
          }
        >
          <CompactTable
            columns={unassignedColumns}
            data={unassigned ?? []}
            loading={unassignedLoading}
            emptyMessage="All active jobs are assigned."
            onRowClick={(row) => navigate(`/jobs/${row.id}?from=/control`)}
            maxRows={8}
          />
        </ControlSection>
      )}

      {/* E. Active Dispatch Board */}
      <ControlSection
        title="Active Dispatch Board"
        description="Most recently updated jobs"
        flush
        actions={
          <Button variant="ghost" size="sm" className="min-h-11 text-xs gap-1"
            onClick={() => navigate("/control/jobs?view=active")}>
            View all <Eye className="h-3 w-3" />
          </Button>
        }
      >
        {dispatchError ? <ListLoadError noun="active jobs" onRetry={refreshDispatch} /> : (<CompactTable
          columns={dispatchColumns}
          data={dispatch ?? []}
          loading={dispatchLoading}
          emptyMessage="No active jobs in pipeline."
            onRowClick={(row) => navigate(`/jobs/${row.id}?from=/control`)}
          maxRows={15}
        />)}
      </ControlSection>

      {/* F. POD Review Queue + Recently Completed */}
      <div className="grid lg:grid-cols-2 gap-4">
        <ControlSection
          title="POD Review Queue"
          description="Oldest first"
          flush
          actions={
            <Button variant="ghost" size="sm" className="min-h-11 text-xs gap-1"
              onClick={() => navigate("/control/pod-review")}>
              Review all <ClipboardCheck className="h-3 w-3" />
            </Button>
          }
        >
          {podError ? <ListLoadError noun="the POD queue" onRetry={refreshPods} /> : (<CompactTable
            columns={podColumns}
            data={podQueue ?? []}
            loading={podLoading}
            emptyMessage="No jobs awaiting POD review."
            onRowClick={(row) => navigate(`/jobs/${row.id}/pod?from=/control`)}
            maxRows={8}
          />)}
          {!podError && (kpis?.podReview ?? 0) > Math.min(podQueue?.length ?? 0, 8) && (
            <p className="text-xs text-muted-foreground mt-2 text-center">
              Showing top {Math.min(podQueue?.length ?? 0, 8)} of {kpis?.podReview} jobs awaiting closure
            </p>
          )}
        </ControlSection>

        <ControlSection
          title="Recently Completed"
          description="Latest completed jobs"
          flush
        >
          {completedError ? <ListLoadError noun="recent completions" onRetry={refreshCompleted} /> : (<CompactTable
            columns={completedColumns}
            data={completed ?? []}
            loading={completedLoading}
            emptyMessage="No recent completions."
            onRowClick={(row) => navigate(`/jobs/${row.id}?from=/control`)}
            maxRows={8}
          />)}
        </ControlSection>
      </div>

      {/* Assign Driver Modal */}
      {assignTarget && (
        <AssignDriverModal
          open={!!assignTarget}
          onOpenChange={(open) => { if (!open) setAssignTarget(null); }}
          jobId={assignTarget.jobId}
          jobRef={assignTarget.jobRef}
          currentDriverId={assignTarget.driverId}
        />
      )}
    </ControlShell>
  );
}
