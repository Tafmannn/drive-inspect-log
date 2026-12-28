import { Link } from "react-router-dom";
import { currentImpact, impactText } from "../eta";
import type { DayPlan } from "../desktop/dayPlan";
import { jobHref } from "../desktop/decisions";
import { clock, dayMinutes } from "../desktop/planTime";

export function EtaAlerts({ plan }: Readonly<{ plan: DayPlan }>) {
  const updates = plan.jobs.flatMap(job => {
    const impact = currentImpact(job, plan);
    if (!impact || !job.report?.reported_eta) return [];
    const at = dayMinutes(job.report.reported_eta, plan.today);
    const expired = at < plan.nowMin;
    const risk = impact.gap != null && impact.gap < 0;
    return [{ job, impact, at, expired, risk }];
  }).sort((a, b) => Number(b.risk) - Number(a.risk) || a.at - b.at);
  if (!updates.length) return null;
  const risks = updates.filter(row => row.risk || row.expired).length;
  return <details className="my-2 rounded-xl border bg-card px-3 text-sm">
    <summary className="cursor-pointer py-3 font-semibold">Controller ETAs ({updates.length}) · {risks} to review</summary>
    {updates.map(({ job, impact, at, expired, risk }) => <div key={job.id} className="border-t py-2">
      <Link to={jobHref(job.id)} className="block min-h-11 py-2 font-semibold text-primary">
        {job.ref} · {job.report.stage} {clock(at)}
      </Link>
      {expired && <p className="font-semibold text-warning">ETA has passed. Check with the driver.</p>}
      <p className={risk ? "font-semibold text-destructive" : ""}>{impactText(impact)}</p>
      {risk && <Link className="block min-h-11 py-2 font-medium text-primary" to={jobHref(impact.next.id)}>Review next collection</Link>}
    </div>)}
  </details>;
}
