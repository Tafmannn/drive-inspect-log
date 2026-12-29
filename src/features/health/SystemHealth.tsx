import { useQuery } from "@tanstack/react-query";
import { Activity, RefreshCw, Gauge, Database, FileWarning, Bug, CloudUpload, CloudAlert, Camera, Scale, CopyCheck, ShieldAlert, ChevronRight, type LucideIcon } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { EvidenceJobs } from "./EvidenceJobs";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/context/AuthContext";
import { healthSchema, indicators, type Indicator, type Reading, type Snapshot } from "./health";

async function loadHealth(): Promise<Snapshot> {
  const start = performance.now();
  const { data, error } = await supabase.rpc("read_operational_health" as never);
  if (error) throw error;
  return { ...healthSchema.parse(data), latency: Math.round(performance.now() - start) };
}

const tone = {
  critical: "border-destructive-border bg-destructive/5 text-destructive-strong",
  review: "border-indigo-300/60 bg-indigo-500/5 text-indigo-800 dark:text-indigo-300",
  normal: "border-border bg-card text-success-strong",
  unknown: "border-border bg-muted/50 text-muted-foreground",
};
const statusLabel = { normal: "Normal", unknown: "Unavailable", critical: "Critical", review: "Review" };
const errors = { to: "/super-admin/errors", action: "Open error feed" };
const uploads = { to: "/pending-uploads", action: "View uploads on this device" };
const inbox = { to: "/control/driver-pay?section=inbox", action: "Review finance alerts" };
const attention = { to: "/super-admin/attention", action: "Open attention centre" };
type Guide = { icon: LucideIcon; help: string; action?: string; to?: string };
const guides: Record<Reading, Guide> = {
  latency: { icon: Gauge, help: "Time to fetch this check. Review from 1.5 seconds, critical from 5 seconds. Check your connection and refresh.", ...errors },
  connections: { icon: Database, help: "Includes idle connections across the server. Review at 75% capacity, critical at 90%. If usage stays high, contact platform support.", ...errors },
  readErrors: { icon: FileWarning, help: "Look for failed attempts to load active jobs in the last hour. One job can have several attempts.", ...errors },
  errors: { icon: Bug, help: "Check errors logged in the last hour for repeated events and affected screens.", ...errors },
  pending: { icon: CloudUpload, help: "Photos waiting to upload or transferring. Keep the affected device online until uploads finish.", ...uploads },
  failedUploads: { icon: CloudAlert, help: "Retry failed or blocked photos on the original device. Keep local evidence until upload is confirmed.", ...uploads },
  waiting: { icon: RefreshCw, help: "Inspections queued or submitting. Ask the driver to reopen Axentra with a connection and check the job status.", ...attention },
  failedSyncs: { icon: RefreshCw, help: "An inspection could not sync. Check the original device for retry instructions before submitting again.", ...attention },
  missing: { icon: Camera, help: "Each stage needs driver and customer signatures and at least one photo from the current run. Open a job to review its evidence." },
  unbalanced: { icon: Scale, help: "Compare each payment with its allocations and credits before making a correction.", to: "/control/driver-pay?section=payments", action: "Review payment history" },
  repeatPayments: { icon: CopyCheck, help: "Check transfers to the same driver on the same day against the statement. Separate payments may be legitimate.", ...inbox },
  highFinance: { icon: ShieldAlert, help: "Check high-priority items under Unusual finance activity in the review inbox.", ...inbox },
};

function ReadingButton({ item, data, account, banner = false }: Readonly<{
  item: Indicator; data: Snapshot; account: string; banner?: boolean;
}>) {
  const { icon: Icon, help, action, to } = guides[item.id];
  const queue = ["pending", "failedUploads", "waiting", "failedSyncs"].includes(item.id);
  const performance = item.id === "latency" || item.id === "connections";
  const focus = "rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-safe:transition motion-safe:active:scale-[.98]";
  return <Dialog>
    <DialogTrigger asChild>
      <button type="button" className={banner
        ? `${focus} flex min-h-11 w-full items-center justify-between gap-2 px-2 text-left hover:bg-destructive/10`
        : `${focus} flex min-w-0 flex-col items-start border p-3 text-left hover:border-primary/50 hover:shadow-sm ${tone[item.level]}`}>
        {banner ? <><span>{item.label}</span><strong className="ml-auto">{item.value}</strong><ChevronRight size={16} aria-hidden /></> : <>
          <span className="mb-2 flex w-full items-center justify-between">
            <span className={`rounded-lg p-1.5 ${item.level !== "normal" ? "bg-current/5" : performance ? "bg-primary-soft text-primary" : "bg-success-soft"}`}><Icon size={16} aria-hidden /></span>
            <ChevronRight size={16} aria-hidden className="text-muted-foreground" />
          </span>
          <span className="text-sm font-medium leading-tight text-foreground [overflow-wrap:anywhere]">{item.label}</span>
          <span className="my-1 flex flex-wrap items-center gap-x-2">
            <strong className={`text-xl font-semibold tabular-nums ${item.level === "normal" ? "text-foreground" : ""}`}>{item.value}</strong>
            {item.level !== "normal" && <span className="text-xs font-semibold">{statusLabel[item.level]}</span>}
          </span>
          <span className="text-xs text-muted-foreground">{item.detail}</span>
        </>}
      </button>
    </DialogTrigger>
    <DialogContent>
      <DialogTitle className="pr-6">{item.label}</DialogTitle>
      <DialogDescription>{item.detail} · {statusLabel[item.level]} · {item.value}</DialogDescription>
      <p className="text-sm">{item.level === "unknown"
        ? queue ? "No recent device reports. Check connectivity and refresh." : "Finance data is unavailable. Check Driver Pay access and availability."
        : help}</p>
      {queue && <p className="text-xs text-muted-foreground">Totals cover {data.reports} reporting accounts in the last 15 minutes. Individual queues stay on each device.</p>}
      {item.id === "missing" && (data.missing > 0
        ? <EvidenceJobs account={account} observed={data.observed} />
        : <p>No finished jobs flagged in this period.</p>)}
      {to && item.level !== "unknown" && <Link className="flex min-h-11 items-center justify-between rounded-lg bg-primary-soft px-3 text-sm font-medium text-primary" to={to}>{action}<ChevronRight size={16} aria-hidden /></Link>}
    </DialogContent>
  </Dialog>;
}

export function HealthReadings({ data, account = "" }: Readonly<{ data: Snapshot; account?: string }>) {
  const items = indicators(data);
  const urgent = items.filter(item => item.level === "critical");
  return <>
    {urgent.length > 0 && <div role="alert" className="mb-3 rounded-xl border border-destructive-border bg-destructive/5 p-2 text-sm text-destructive-strong">
      <strong className="flex items-center gap-2 px-2 pt-1"><ShieldAlert size={16} aria-hidden />Needs attention now</strong>
      {urgent.map(item => <ReadingButton key={item.id} item={item} account={account} data={data} banner />)}
    </div>}
    <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-4">
      {items.map(item => <ReadingButton key={item.id} item={item} account={account} data={data} />)}
    </div>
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
    {!unavailable && data && <HealthReadings account={user.id} data={data} />}
    {!unavailable && !data && <output>Checking services…</output>}
    <nav aria-label="Investigate health alerts" className="mt-2 flex flex-wrap gap-x-5 text-sm font-medium text-primary">
      <Link className="py-2" to="/super-admin/errors">Error feed</Link>
      <Link className="py-2" to="/super-admin/attention">Attention centre</Link>
      <Link className="py-2" to="/control/driver-pay">Driver pay</Link>
      <Link className="py-2" to="/super-admin/jobs">Review jobs</Link>
    </nav>
  </section>;
}
