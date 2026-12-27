import { ListLoadError } from "@/components/ListLoadError";
/**
 * Profitability Control Page — /control/profitability
 * Revenue, logged cost and margin per completed job.
 */
import { MarginCard } from "../components/MarginCard";
import { findProfit, SHOW_PROFIT } from "../desktop/money/profit";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ControlShell, ControlHeader, ControlSection } from "../components/shared/ControlShell";
import { KpiStrip } from "../components/shared/KpiStrip";
import type { CompactColumn } from "../components/shared/CompactTable";
import { ResponsiveList } from "../components/shared/ResponsiveList";
import { StatusChip } from "../components/shared/StatusChip";
import { FilterBar } from "../components/shared/FilterBar";
import {
  useProfitabilityData,
  PROFITABILITY_PERIODS,
  DEFAULT_PROFITABILITY_PERIOD,
  isProfitabilityPeriod,
  type ProfitabilityRow,
} from "../hooks/useControlProfitabilityData";
import { formatGbp } from "../lib/financeBreakdown";
import { Button } from "@/components/ui/button";
import { TrendingUp, TrendingDown, PoundSterling, ReceiptPoundSterling as Receipt, AlertTriangle } from "lucide-react";

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit" });
}

export function ControlProfitability() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const raw = params.get("period");
  const period = isProfitabilityPeriod(raw) ? raw : DEFAULT_PROFITABILITY_PERIOD;
  const show = SHOW_PROFIT.find(([key]) => key === params.get("show"))?.[0] ?? "all";
  const search = params.get("search") ?? "";
  const change = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const from = encodeURIComponent("/control/profitability" + (params.size ? "?" + params.toString() : ""));
  const href = (id: string) => "/jobs/" + id + "?from=" + from;
  const { data, isLoading, isError, refetch } = useProfitabilityData(period);

  const visible = findProfit(data?.rows ?? [], show, search);
  const unpriced = data?.kpis.jobsWithoutPrice;
  const kpiItems = [
    { label: "Jobs", value: data?.kpis.jobCount, icon: Receipt, variant: "default" as const, loading: isLoading },
    { label: "Revenue", value: data ? formatGbp(data.kpis.totalRevenue) : undefined, icon: PoundSterling, variant: "info" as const, loading: isLoading },
    { label: "Logged Cost", value: data ? formatGbp(data.kpis.totalCost) : undefined, icon: PoundSterling, variant: "default" as const, loading: isLoading },
    {
      label: data?.kpis.jobsWithIncompleteCost ? "Provisional margin" : "Net Margin",
      value: data ? formatGbp(data.kpis.netMargin) : undefined,
      icon: data && data.kpis.netMargin < 0 ? TrendingDown : TrendingUp,
      variant: data && data.kpis.netMargin < 0 ? ("destructive" as const) : ("success" as const),
      loading: isLoading,
    },
    {
      label: "Incomplete Cost Data",
      value: data?.kpis.jobsWithIncompleteCost,
      icon: AlertTriangle,
      variant: data?.kpis.jobsWithIncompleteCost ? ("warning" as const) : ("default" as const),
      loading: isLoading,
    },
  ];

  const columns: CompactColumn<ProfitabilityRow>[] = [
    {
      key: "date",
      header: "Completed",
      className: "w-[90px]",
      render: (r) => <span className="text-xs text-foreground">{shortDate(r.completedAt)}</span>,
    },
    {
      key: "job",
      header: "Job",
      className: "w-[110px]",
      render: (r) => (
        <button
          type="button"
          className="text-xs text-primary hover:underline truncate block max-w-[110px]"
          onClick={(e) => { e.stopPropagation(); navigate(href(r.jobId)); }}
        >
          {r.jobNumber || r.vehicleReg}
        </button>
      ),
    },
    {
      key: "client",
      header: "Client",
      render: (r) => <span className="text-xs text-foreground truncate block max-w-[140px]">{r.clientName || "—"}</span>,
    },
    {
      key: "driver",
      header: "Driver",
      render: (r) => <span className="text-xs text-muted-foreground truncate block max-w-[120px]">{r.driverName || "—"}</span>,
    },
    {
      key: "revenue",
      header: "Revenue",
      className: "w-[85px] text-right",
      render: (r) => <span className="text-xs tabular-nums text-foreground">{r.priceMissing ? "No price" : formatGbp(r.revenue)}</span>,
    },
    {
      key: "cost",
      header: "Cost",
      className: "w-[85px] text-right",
      render: (r) => (
        <span className="text-xs tabular-nums text-muted-foreground">
          {formatGbp(r.cost)}{r.costIncomplete ? "*" : ""}
        </span>
      ),
    },
    {
      key: "margin",
      header: "Margin",
      className: "w-[90px] text-right",
      render: (r) => r.priceMissing ? <span className="text-xs text-muted-foreground">Not known</span> : (
        <span className={`text-xs font-semibold tabular-nums ${r.margin < 0 ? "text-destructive" : "text-foreground"}`}>
          {formatGbp(r.margin)}
        </span>
      ),
    },
    {
      key: "marginPct",
      header: "Margin %",
      className: "w-[80px] text-right",
      render: (r) =>
        r.priceMissing || r.marginPct == null ? (
          <span className="text-xs text-muted-foreground">—</span>
        ) : (
          <StatusChip
            label={`${r.marginPct.toFixed(0)}%`}
            variant={r.marginPct < 0 ? "destructive" : r.marginPct < 15 ? "warning" : "success"}
            className="text-[9px]"
          />
        ),
    },
  ];

  return (
    <ControlShell>
      <ControlHeader
        title="Profitability"
        subtitle="Revenue, logged cost and margin for completed jobs — sorted worst margin first"
      />

      <KpiStrip items={kpiItems} className="grid-cols-2 lg:grid-cols-5" />
      {!!unpriced && (
        <p role="status" className="text-xs text-muted-foreground">
          {unpriced} {unpriced === 1 ? "job has no price, so it isn't" : "jobs have no price, so they aren't"} in the revenue, cost or margin above.
        </p>
      )}

      <FilterBar>
        {PROFITABILITY_PERIODS.map((opt) => (
          <Button
            key={opt.value}
            variant={period === opt.value ? "default" : "outline"}
            size="sm"
            className="text-xs min-h-11" aria-pressed={period === opt.value}
            onClick={() => change("period", opt.value)}
          >
            {opt.label}
          </Button>
        ))}
        <input type="search" className="min-h-11 w-full rounded-lg border bg-background px-3" aria-label="Search profitability" placeholder="Job, reg, client or driver" value={search} onChange={e => change("search", e.target.value)} />
        <select className="min-h-11 w-full rounded-lg border bg-background px-3" aria-label="Filter jobs" value={show} onChange={e => change("show", e.target.value)}>
          {SHOW_PROFIT.map(([key, label]) => <option key={key} value={key}>{key === "pay" ? "Incomplete costs" : label}</option>)}
        </select>
      </FilterBar>

      <ControlSection
        title="Jobs"
        description={data ? `${visible.length} of ${data.rows.length} jobs · Totals cover the whole period` : undefined}
        flush
      >
        {isError ? <ListLoadError noun="profitability data" onRetry={refetch} /> : <ResponsiveList
          columns={columns}
          rows={visible}
          renderCard={row => <MarginCard row={row} href={href(row.jobId)} />}
          loading={isLoading}
          emptyMessage={search || show !== "all" ? "No jobs match these filters." : "No completed jobs in this period."}
          onRowClick={(row) => navigate(href(row.jobId))}
        />}
      </ControlSection>
    </ControlShell>
  );
}
