import { useQuery } from "@tanstack/react-query";
import { Activity, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/context/AuthContext";
import { healthSchema, indicators, type Snapshot } from "./health";

async function loadHealth(): Promise<Snapshot> {
  const start = performance.now();
  const { data, error } = await supabase.rpc("read_operational_health" as never);
  if (error) throw error;
  return { ...healthSchema.parse(data), latency: Math.round(performance.now() - start) };
}

const tone = {
  critical: "text-destructive", review: "text-warning",
  normal: "text-foreground", unknown: "text-muted-foreground",
};

const statusLabel = { unknown: "Unavailable", critical: "Critical", review: "Review" };

export function HealthReadings({ data }: Readonly<{ data: Snapshot }>) {
  const items = indicators(data);
  const urgent = items.filter(item => item.level === "critical");
  return <>
    {urgent.length > 0 && <p role="alert" className="mb-3 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
      <strong>Needs attention now</strong> · {urgent.map(item => item.label).join(" · ")}
    </p>}
    <dl className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-4">
      {items.map(item => <div key={item.label} className="rounded-lg border p-3">
        <dt className="text-sm font-medium">{item.label}</dt>
        <dd className={tone[item.level]}>
          <span className="text-xl font-semibold tabular-nums">{item.value}</span>
          {item.level !== "normal" && <span className="block text-xs font-medium">{statusLabel[item.level]}</span>}
        </dd>
        <dd className="mt-1 text-xs text-muted-foreground">{item.detail}</dd>
      </div>)}
    </dl>
    <p className="mt-3 text-xs text-muted-foreground">
      Queue counts use the latest report from each of {data.reports} accounts in the past 15 minutes. Offline devices may be missing.
      Evidence checks look for both signatures and a photo at each stage of the current run.
      Repeat payments may be legitimate. Verify the statement before acting.
    </p>
  </>;
}

export function SystemHealth() {
  const { user, isSuperAdmin } = useAuth();
  const allowed = !!user && isSuperAdmin;
  const health = useQuery({
    queryKey: ["system-health", user?.id], queryFn: loadHealth, enabled: allowed,
    refetchInterval: 60_000, staleTime: 30_000, retry: 1, gcTime: 0,
  });
  if (!allowed) return null;
  const data = health.data;
  const unavailable = health.isError || health.isPaused;
  return <section aria-label="System health" className="rounded-xl border bg-card p-4 text-card-foreground">
    <div className="mb-3 flex items-center justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold"><Activity size={18} aria-hidden />System health</h2>
        <p className="text-xs text-muted-foreground">Your organisation · {data && !unavailable ? "Checked " + new Date(data.observed).toLocaleTimeString("en-GB") : "Updates every minute"}</p>
      </div>
      <button type="button" className="flex min-h-11 items-center gap-1 text-sm font-medium text-primary" disabled={health.isFetching} onClick={() => void health.refetch()}>
        <RefreshCw size={15} aria-hidden />Refresh
      </button>
    </div>
    {unavailable && <p role="alert">Live health data unavailable. Refresh when connected.</p>}
    {!unavailable && data && <HealthReadings data={data} />}
    {!unavailable && !data && <output>Checking services…</output>}
    <nav aria-label="Investigate health alerts" className="mt-2 flex flex-wrap gap-x-5 text-sm font-medium text-primary">
      <Link className="py-2" to="/super-admin/errors">Error feed</Link>
      <Link className="py-2" to="/super-admin/attention">Attention centre</Link>
      <Link className="py-2" to="/control/driver-pay">Driver pay</Link>
      <Link className="py-2" to="/super-admin/jobs">Review jobs</Link>
    </nav>
  </section>;
}
