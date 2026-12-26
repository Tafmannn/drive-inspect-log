/**
 * What needs a person today, most urgent first. Each one shows the facts, a
 * suggestion where the app has grounds for one, and why. Nothing happens until
 * a button is pressed.
 */
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { DayPlan } from "./dayPlan";
import type { Decision } from "./decisions";
import { AssignBody, OverdueBody, quiet, RoadBody, small, type AssignActions } from "./JobAdvice";
import type { DriverFits } from "./useDriverFits";
import { countWord } from "./planTime";

const SHOWN = 5;
const DOT = { danger: "bg-destructive", warning: "bg-warning", info: "bg-info" } as const;

export interface PanelActions extends AssignActions {
  showAlerts: (decision: Decision | "all" | "handled") => void;
}

function ListBody({ decision, actions }: { decision: Decision; actions: PanelActions }) {
  const items = decision.items ?? [];
  const single = items.length === 1 ? items[0] : null;
  const review = decision.kind === "pods" ? { to: "/control/pod-review", label: "Review PODs" } : decision.kind === "stale" ? { to: "/control/jobs?view=stale", label: "See these jobs" } : null;
  return (
    <>
      {single && decision.kind !== "pods" ? (
        <p className="text-[13px] leading-[18px] text-foreground/85">{single.detail}</p>
      ) : (
        <ul className="-mx-2">
          {items.slice(0, SHOWN).map((item) => (
            <li key={item.key}>
              <Link to={item.href} className="block rounded-md px-2 py-1.5 text-[13px] leading-[18px] hover:bg-muted">
                <span className="font-semibold text-primary">{item.label}</span>
                <span className="block text-xs text-muted-foreground">{item.detail}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {review && <Button asChild size="sm" className={small}><Link to={review.to}>{review.label}</Link></Button>}
        {decision.kind === "alerts" && single && <Button asChild size="sm" className={small}><Link to={single.href}>Open</Link></Button>}
        {decision.kind === "alerts" && (
          <Button variant="outline" size="sm" className={quiet} onClick={() => actions.showAlerts(decision)}>
            {single ? "Mark as handled" : items.length > SHOWN ? `See all ${items.length}` : "Mark as handled"}
          </Button>
        )}
      </div>
    </>
  );
}

function DecisionBody({ decision, plan, fits, actions }: { decision: Decision; plan: DayPlan; fits: DriverFits; actions: PanelActions }) {
  if (decision.kind === "assign" && decision.job) return <AssignBody job={decision.job} plan={plan} fits={fits} actions={actions} />;
  if (decision.kind === "road") return <RoadBody decision={decision} plan={plan} />;
  if (decision.kind === "overdue") return <OverdueBody decision={decision} plan={plan} actions={actions} />;
  return <ListBody decision={decision} actions={actions} />;
}

interface PanelProps {
  decisions: Decision[];
  openId: string | null;
  onOpen: (id: string | null) => void;
  plan: DayPlan | null;
  fits: DriverFits;
  actions: PanelActions;
  loading: boolean;
  /** Set when alerts or PODs could not be read: the list may be missing items. */
  alertsFailed: boolean;
  onRetryAlerts: () => void;
  handledCount: number;
  alertCount: number;
}

export function DecisionsPanel(p: PanelProps) {
  const n = p.decisions.length;
  // Without a plan nothing has been checked, so it must never read as all clear.
  const unknown = !p.loading && !p.plan;
  const heading = p.loading ? "Checking today" : unknown ? "Decisions" : n ? `${countWord(n, true)} ${n === 1 ? "decision" : "decisions"} for you` : p.alertsFailed ? "Decisions" : "All clear";
  return (
    <section aria-labelledby="decisions-title" className="flex min-h-full flex-col">
      <header className="flex min-h-[60px] items-center justify-between gap-3 border-b px-5">
        <h2 id="decisions-title" className="text-[17px] font-semibold leading-6 tracking-[-0.01em]">{heading}</h2>
        {n > 1 && <span className="hidden shrink-0 text-xs text-muted-foreground min-[1380px]:block">Most urgent first</span>}
      </header>
      {p.alertsFailed && (
        <div role="alert" className="border-b bg-warning-soft px-5 py-3 text-[13px] leading-[18px]">
          Some checks couldn't be loaded, so something may be missing here.{" "}
          <button type="button" className="font-semibold text-primary underline-offset-2 hover:underline" onClick={p.onRetryAlerts}>Try again</button>
        </div>
      )}
      {p.loading ? (
        <div className="space-y-3 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>
      ) : unknown ? (
        <p className="px-5 py-8 text-sm text-muted-foreground">Decisions will show here once today's plan loads.</p>
      ) : n === 0 ? (
        !p.alertsFailed && <p className="px-5 py-8 text-sm text-muted-foreground">Every move has a driver, nothing is running over and no alerts are open.</p>
      ) : (
        <ul>
          {p.decisions.map((d) => {
            const open = d.id === p.openId;
            return (
              <li key={d.id} className={cn("border-b", open && "bg-background/60")}>
                <h3>
                  <button type="button" aria-expanded={open} onClick={() => p.onOpen(open ? null : d.id)} className="flex w-full gap-3 px-5 py-3 text-left transition-colors hover:bg-muted/60">
                    <span aria-hidden className={cn("mt-[7px] h-2 w-2 shrink-0 rounded-full", DOT[d.tone])} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold leading-5">{d.title}</span>
                      {d.detail && <span className="block truncate text-[13px] leading-[18px] text-muted-foreground">{d.detail}</span>}
                    </span>
                    {d.when && <span className="shrink-0 pt-0.5 text-xs text-muted-foreground">{d.when}</span>}
                  </button>
                </h3>
                {open && p.plan && <div className="space-y-3.5 pb-4 pl-10 pr-5"><DecisionBody decision={d} plan={p.plan} fits={p.fits} actions={p.actions} /></div>}
              </li>
            );
          })}
        </ul>
      )}
      <footer className="mt-auto space-y-2 px-5 py-4 text-xs text-muted-foreground">
        <p>Suggestions use today's jobs, routes and driver records. Nothing changes until you approve it.</p>
        <p className="flex gap-4">
          {p.alertCount > 0 && <button type="button" className="font-semibold text-primary hover:underline" onClick={() => p.actions.showAlerts("all")}>All alerts ({p.alertCount})</button>}
          {p.handledCount > 0 && <button type="button" className="font-semibold text-primary hover:underline" onClick={() => p.actions.showAlerts("handled")}>Handled alerts ({p.handledCount})</button>}
        </p>
      </footer>
    </section>
  );
}
