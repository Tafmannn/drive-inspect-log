/**
 * The Jobs views on a desktop: in the menu under Jobs, or along the top of the
 * page while the menu is folded. Same views and addresses as every other
 * screen size (see pages/jobs/jobsView).
 */
import { Link, useSearchParams } from "react-router-dom";
import { cn } from "@/lib/utils";
import { useAdminJobQueueKpis } from "@/hooks/useAdminJobQueues";
import { JOBS_VIEWS, jobsViewUrl, resolveJobsView, type JobsView } from "../../pages/jobs/jobsView";
import { useJobsWork } from "./useJobsWork";
import { VIEW_TEXT } from "./viewText";

/** Counts that are actually known. A count that failed to load is left out, never shown as 0. */
function useViewCounts(): Partial<Record<JobsView, number | null>> {
  const { lines, queues, plan, attention } = useJobsWork();
  const { data } = useAdminJobQueueKpis();
  return {
    // Late moves come from the plan and signatures from the alerts, so without both this is not the full count.
    attention: plan && attention.data ? lines?.filter((l) => l.step.group === "needs").length : null,
    evidence: queues.data?.missingEvidence.length,
    unassigned: data?.unassigned, stale: data?.stale, active: data?.active, review: data?.podReview,
  };
}

function useViews() {
  const [params] = useSearchParams();
  const counts = useViewCounts();
  const current = resolveJobsView(params);
  const search = params.get("search") ?? "";
  return JOBS_VIEWS.map(({ value }) => ({
    value, label: VIEW_TEXT[value].label, count: counts[value] ?? null, to: jobsViewUrl(value, search), current: value === current,
  }));
}

export function JobsViewsMenu() {
  return (
    <ul aria-label="Job views" className="mb-1.5 mt-0.5 space-y-px">
      {useViews().map((v) => (
        <li key={v.value}>
          <Link to={v.to} aria-current={v.current ? "true" : undefined} className="cc-side__view flex items-center gap-2 rounded-lg py-[5px] pl-9 pr-2.5 text-[13px] leading-[18px] transition-colors">
            <span className="min-w-0 flex-1 truncate">{v.label}</span>
            {v.count != null && <span className="text-xs tabular-nums">{v.count}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function JobsViewsRow() {
  return (
    <nav aria-label="Job views">
      <ul className="-mx-2.5 flex flex-wrap gap-1">
        {useViews().map((v) => (
          <li key={v.value}>
            <Link to={v.to} aria-current={v.current ? "true" : undefined}
              className={cn("block rounded-lg px-2.5 py-1.5 text-[13px] font-semibold leading-[18px] transition-colors", v.current ? "bg-primary-soft text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
              {v.label}{v.count != null && <span className="ml-1.5 tabular-nums">{v.count}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
