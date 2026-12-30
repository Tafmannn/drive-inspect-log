/**
 * POD Review — /control/pod-review
 *
 * The one closure screen for admins and the owner, on every screen size.
 * Merges the old mobile page (/admin/pod-review: evidence groups, signature
 * checks) and the old desktop table (status filters, server KPIs, stale cue):
 *   - "Review queue" (default) groups the queue by evidence: missing delivery
 *     inspection, missing signatures, ready to confirm; recently completed
 *     sits underneath, collapsed;
 *   - flat views by evidence or status;
 *   - Confirm completes the job through the validated server RPC;
 *   - cards below 1024px, a table above; view and search live in the URL.
 *
 * ACTIONS: View → /jobs/:id · Review POD → /jobs/:id/pod ·
 * Inspect → /inspection/:id/delivery · Confirm → completeJobRpc
 */
import { useState, useMemo, useCallback, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ControlShell, ControlHeader, ControlSection } from "../components/shared/ControlShell";
import { KpiStrip } from "../components/shared/KpiStrip";
import { SearchBox } from "@/components/SearchBox";
import { ViewChips } from "../components/shared/ViewChips";
import { ResponsiveList } from "../components/shared/ResponsiveList";
import type { CompactColumn } from "../components/shared/CompactTable";
import {
  useClosureReviewQueue,
  isReadyForClosure,
  useClosureKpis,
  selectClosureRows,
  type ClosureReviewRow,
  type ClosureReviewData,
  type ClosureStatusFilter,
} from "../hooks/useClosureReview";
import { useConfirmReview } from "../hooks/useConfirmReview";
import { useAddressSearch } from "@/hooks/useAddressSearch";
import { POD_VIEWS, canConfirmReview, podViewQuery, podViewUrl, resolvePodView } from "./pod/podView";
import { PodReviewCard, EvidenceCues, type PodReviewActions } from "./pod/PodReviewCard";
import { humanAge } from "./jobs/jobsUtils";
import { UKPlate } from "@/components/UKPlate";
import { Button } from "@/components/ui/button";
import { dispatchStatus } from "@/features/jobs/selectors";
import { useRefetchOnFocus } from "@/hooks/useRefetchOnFocus";
import { cn } from "@/lib/utils";
import {
  Search, ClipboardCheck, FileCheck, Truck, AlertTriangle, PenTool,
  Eye, FileText, ClipboardList, CheckCircle, Loader2,
} from "lucide-react";

const REFETCH_KEYS = [["closure-review-queue"], ["closure-review-kpis"]];

function buildColumns(a: PodReviewActions): CompactColumn<ClosureReviewRow>[] {
  return [
    {
      key: "ref",
      header: "Ref",
      className: "w-[100px]",
      render: (r) => <span className="text-xs font-semibold text-foreground">{r.external_job_number || r.id.slice(0, 8)}</span>,
    },
    {
      key: "vehicle",
      header: "Vehicle",
      className: "w-[130px]",
      render: (r) => (
        <div className="flex flex-col gap-0.5">
          <UKPlate size="table" reg={r.vehicle_reg} />
          <span className="text-[10px] text-muted-foreground truncate">
            {[r.vehicle_make, r.vehicle_model].filter(Boolean).join(" ")}
          </span>
        </div>
      ),
    },
    {
      key: "client",
      header: "Client",
      className: "w-[120px]",
      render: (r) => (
        <span className="text-xs text-foreground truncate block max-w-[120px]">{r.client_company || r.client_name || "—"}</span>
      ),
    },
    {
      key: "driver",
      header: "Driver",
      className: "w-[110px]",
      render: (r) =>
        r.resolvedDriverName ? (
          <span className="text-xs text-foreground">{r.resolvedDriverName}</span>
        ) : (
          <span className="text-xs font-medium text-warning">Unassigned</span>
        ),
    },
    {
      key: "delivery",
      header: "Delivery",
      render: (r) => (
        <span className="text-xs text-muted-foreground whitespace-nowrap">{r.delivery_city || r.delivery_postcode}</span>
      ),
    },
    {
      key: "status",
      header: "Status",
      className: "w-[100px]",
      render: (r) => {
        const s = dispatchStatus(r);
        return (
          <span
            data-status-tone={s.tone}
            className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase whitespace-nowrap"
          >
            {s.label}
          </span>
        );
      },
    },
    {
      key: "evidence",
      header: "Evidence",
      className: "w-[170px]",
      render: (r) => <EvidenceCues row={r} compact />,
    },
    {
      key: "age",
      header: "Age",
      className: "w-[55px] text-right",
      render: (r) => <span className="text-[11px] text-muted-foreground tabular-nums">{humanAge(r.completed_at ?? r.updated_at)}</span>,
    },
    {
      key: "actions",
      header: "",
      className: "w-[230px] text-right",
      render: (r) => (
        <div className="flex items-center justify-end gap-1">
          {canConfirmReview(r) && isReadyForClosure(r) && (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 text-[10px] px-2 text-primary"
              disabled={a.confirmingId === r.id}
              onClick={(e) => { e.stopPropagation(); a.onConfirm(r); }}
            >
              {a.confirmingId === r.id ? <Loader2 className="h-3 w-3 animate-spin mr-0.5" /> : <CheckCircle className="h-3 w-3 mr-0.5" />} Confirm
            </Button>
          )}
          <Button variant="ghost" size="sm" className="h-6 text-[10px] px-2" onClick={(e) => { e.stopPropagation(); a.onPod(r); }}>
            <FileText className="h-3 w-3 mr-0.5" /> POD
          </Button>
          {r.missingDeliveryInspection && (
            <Button variant="ghost" size="sm" className="h-6 text-[10px] px-2 text-warning" onClick={(e) => { e.stopPropagation(); a.onInspect(r); }}>
              <ClipboardList className="h-3 w-3 mr-0.5" /> Inspect
            </Button>
          )}
          <Button variant="ghost" size="sm" className="h-6 text-[10px] px-2" onClick={(e) => { e.stopPropagation(); a.onView(r); }}>
            <Eye className="h-3 w-3 mr-0.5" /> View
          </Button>
        </div>
      ),
    },
  ];
}

function filteredJobCount(count: number, loading: boolean) {
  if (loading) return "Loading…";
  return count === 1 ? "1 job" : `${count} jobs`;
}

export function ControlPodReview() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const view = resolvePodView(searchParams);
  const saved = searchParams.get("search") ?? "";
  const { search, setSearch, typed } = useAddressSearch(saved, (term) => setSearchParams(podViewQuery(view, term), { replace: true }));
  const { onConfirm, confirmingId } = useConfirmReview();

  // Translate old ?filter= links into ?view= without a history entry.
  useEffect(() => {
    const canonical = podViewQuery(view, saved);
    if (canonical.toString() !== searchParams.toString()) setSearchParams(canonical, { replace: true });
  }, [view, saved, searchParams, setSearchParams]);

  const setView = useCallback((v: ClosureStatusFilter) => setSearchParams(podViewQuery(v, typed())), [typed, setSearchParams]);

  const { data, isLoading, error, refetch } = useClosureReviewQueue();
  const { data: kpis, isLoading: kpisLoading, isError: totalsFailed, refetch: retryTotals } = useClosureKpis();
  useRefetchOnFocus(REFETCH_KEYS);

  const from = encodeURIComponent(podViewUrl(view, search));

  const actions: PodReviewActions = useMemo(
    () => ({
      onView: (r) => navigate(`/jobs/${r.id}?from=${from}`),
      onPod: (r) => navigate(`/jobs/${r.id}/pod?from=${from}`),
      onInspect: (r) => navigate(`/inspection/${r.id}/delivery`),
      onConfirm: (r) => void onConfirm(r),
      confirmingId,
    }),
    [navigate, from, onConfirm, confirmingId],
  );
  const columns = useMemo(() => buildColumns(actions), [actions]);
  const renderCard = useCallback((r: ClosureReviewRow) => <PodReviewCard row={r} actions={actions} />, [actions]);

  const missingSignatures = data?.signaturesUnknown ? undefined : data?.queue.filter((r) => r.evidence === "missing_signatures").length;
  const ready = data?.signaturesUnknown ? undefined : data?.queue.filter(isReadyForClosure).length;

  const kpiItems = [
    { label: "Review queue", value: kpis?.reviewQueue, icon: ClipboardCheck, variant: "warning" as const, loading: kpisLoading, onClick: () => setView("all") },
    { label: "Ready to confirm", value: ready, icon: CheckCircle, variant: "success" as const, loading: isLoading, onClick: () => setView("ready") },
    { label: "Missing signatures", value: missingSignatures, icon: PenTool, variant: missingSignatures ? ("warning" as const) : ("default" as const), loading: isLoading, onClick: () => setView("missing_signatures") },
    { label: "No delivery insp.", value: kpis?.missingDeliveryInspection, icon: AlertTriangle, variant: kpis?.missingDeliveryInspection ? ("destructive" as const) : ("default" as const), loading: kpisLoading, onClick: () => setView("missing_delivery_inspection") },
    { label: "POD ready", value: kpis?.podReady, icon: FileCheck, variant: "info" as const, loading: kpisLoading, onClick: () => setView("pod_ready") },
    { label: "Delivery complete", value: kpis?.deliveryComplete, icon: Truck, variant: "default" as const, loading: kpisLoading, onClick: () => setView("delivery_complete") },
  ];

  return (
    <ControlShell>
      <ControlHeader title="POD Review" subtitle="Check evidence, confirm deliveries and close jobs" />

      {totalsFailed && <Button variant="outline" className="min-h-11" onClick={() => void retryTotals()}>Totals unavailable · Retry</Button>}
      <KpiStrip items={kpiItems} className="grid-cols-2 sm:grid-cols-3 lg:grid-cols-6" />

      <div className="rounded-lg border bg-card px-3 py-2.5 space-y-2 lg:space-y-0 lg:flex lg:flex-wrap lg:items-center lg:gap-2">
        <div className="relative lg:flex-1 lg:min-w-[200px] lg:max-w-sm">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 lg:h-3.5 lg:w-3.5 text-muted-foreground" />
          <SearchBox
            placeholder="Search reg, driver, client, postcode…"
            className="pl-9 lg:pl-8 h-11 lg:h-8 text-sm lg:text-xs"
            value={search}
            onChange={setSearch}
            aria-label="Search POD review"
          />
        </div>
        <ViewChips options={POD_VIEWS} value={view} onChange={setView} ariaLabel="POD review views" />
      </div>

      {data?.signaturesUnknown && <div role="alert" className="rounded-xl border p-3 text-sm">
        Signatures could not be verified. Refresh before confirming a delivery.
        <Button type="button" className="min-h-11" variant="link" onClick={() => void refetch()}>Retry signature check</Button>
      </div>}
      <ReviewResults
        view={view} search={search} data={data} isLoading={isLoading}
        error={error} refetch={refetch} columns={columns} onRowClick={actions.onView} renderCard={renderCard}
      />
    </ControlShell>
  );
}

function ReviewResults({
  view, search, data, isLoading, error, refetch, columns, onRowClick, renderCard,
}: Readonly<{
  view: ClosureStatusFilter;
  search: string;
  data: ClosureReviewData | undefined;
  isLoading: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
  columns: CompactColumn<ClosureReviewRow>[];
  onRowClick: PodReviewActions["onView"];
  renderCard: (row: ClosureReviewRow) => React.ReactNode;
}>) {
  if (error) {
    return (
      <ControlSection>
        <div className="py-6 text-center">
          <p className="text-sm text-destructive mb-2">
            Failed to load: {error instanceof Error ? error.message : "Unknown error"}
          </p>
          <Button variant="outline" size="sm" onClick={() => void refetch()}>Retry</Button>
        </div>
      </ControlSection>
    );
  }

  const rowsFor = (filter: ClosureStatusFilter) => selectClosureRows(data, filter, search);
  if (view !== "all") {
    const filteredRows = rowsFor(view);
    const viewLabel = POD_VIEWS.find(v => v.value === view)?.label ?? "Review queue";
    const waiting = data?.signaturesUnknown && (view === "ready" || view === "missing_signatures");
    return (
      <ControlSection
        title={viewLabel}
        description={filteredJobCount(filteredRows.length, isLoading)}
        flush
      >
        <ResponsiveList<ClosureReviewRow>
          rows={filteredRows}
          columns={columns}
          loading={isLoading}
          emptyMessage={waiting ? "Waiting for signature checks." : "No jobs in this view."}
          onRowClick={onRowClick}
          renderCard={renderCard}
        />
      </ControlSection>
    );
  }

  const allRows = rowsFor("all");
  const pickupOnly = allRows.filter(row => row.evidence === "complete" && row.missingPickupInspection);
  const listProps = { loading: isLoading, columns, onRowClick, renderCard };
  return (
    <>
      <Group title="Missing delivery inspection" icon={ClipboardList} iconClass="text-destructive"
        rows={rowsFor("missing_delivery_inspection")} {...listProps}
        emptyText={search ? "No matching jobs." : "All closure jobs have a delivery inspection."} />
      {data?.signaturesUnknown ? <Group title="Signatures unverified" icon={PenTool} iconClass="text-warning"
        rows={allRows.filter(row => !row.missingDeliveryInspection)} {...listProps}
        emptyText="No matching jobs." /> :
      <Group title="Missing signatures" icon={PenTool} iconClass="text-warning"
        rows={rowsFor("missing_signatures")} {...listProps}
        emptyText={search ? "No matching jobs." : "All inspected jobs have both signatures."} />}
      {!!pickupOnly.length && <Group title="Missing collection inspection" icon={ClipboardList} iconClass="text-warning"
        rows={pickupOnly} {...listProps} emptyText="No matching jobs." />}
      <Group title="Ready to confirm" icon={FileCheck} iconClass="text-primary"
        rows={rowsFor("ready")} {...listProps}
        emptyText="No jobs with complete evidence waiting." />
      <Group title="Recently completed (7d)" icon={CheckCircle} iconClass="text-success"
        rows={rowsFor("recently_completed")} {...listProps}
        emptyText="No recently completed jobs." collapsible />
    </>
  );
}

function Group({
  title, icon: Icon, iconClass, rows, loading, emptyText, columns, onRowClick, renderCard, collapsible,
}: {
  title: string;
  icon: React.ComponentType<{ className?: string }>;
  iconClass?: string;
  rows: ClosureReviewRow[];
  loading: boolean;
  emptyText: string;
  columns: CompactColumn<ClosureReviewRow>[];
  onRowClick: (r: ClosureReviewRow) => void;
  renderCard: (r: ClosureReviewRow) => React.ReactNode;
  collapsible?: boolean;
}) {
  const [collapsed, setCollapsed] = useState(!!collapsible);
  return (
    <section className="rounded-lg border bg-card" aria-label={title}>
      <button
        type="button"
        className={cn("flex items-center gap-2 w-full text-left px-4 py-3 min-h-[44px]", !collapsible && "cursor-default")}
        onClick={() => collapsible && setCollapsed((c) => !c)}
        aria-expanded={collapsible ? !collapsed : undefined}
      >
        <Icon className={cn("h-4 w-4", iconClass ?? "text-muted-foreground")} />
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        <span className="text-[11px] font-medium text-muted-foreground">({loading ? "…" : rows.length})</span>
        {collapsible && <span className="text-[11px] text-muted-foreground ml-auto">{collapsed ? "Show" : "Hide"}</span>}
      </button>
      {!collapsed && (
        <ResponsiveList<ClosureReviewRow>
          rows={rows}
          columns={columns}
          loading={loading}
          emptyMessage={emptyText}
          onRowClick={onRowClick}
          renderCard={renderCard}
        />
      )}
    </section>
  );
}
