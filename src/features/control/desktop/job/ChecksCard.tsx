/** What stands between this job and closing. It never closes a job itself: the POD page has the final say. */
import { Check as Tick, Eye, Minus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Suggestion } from "../JobAdvice";
import type { JobFacts } from "./jobFacts";
import { Card, Go } from "./parts";
import { checkCount, unreadChecks, type Check, type CheckState } from "./story";

const ICON: Record<CheckState, { icon: typeof Tick; tone: string; says: string }> = {
  fail: { icon: X, tone: "bg-destructive text-destructive-foreground", says: "Failed" },
  look: { icon: Eye, tone: "bg-warning-soft text-warning-strong", says: "Worth a look" },
  accepted: { icon: Minus, tone: "bg-warning-soft text-warning-strong", says: "Acknowledged" },
  pass: { icon: Tick, tone: "bg-success text-success-foreground", says: "Passed" },
  none: { icon: Minus, tone: "bg-muted text-muted-foreground", says: "Not judged" },
};

export function CheckList({ checks, onAcknowledge, onUndo }: { checks: Check[]; onAcknowledge?: (code: string) => void; onUndo?: (code: string) => void }) {
  return (
    <ul className="space-y-3">
      {checks.map((c) => {
        const { icon: Icon, tone, says } = ICON[c.state];
        const act = c.code && (c.state === "fail" ? onAcknowledge : c.state === "accepted" ? onUndo : undefined);
        return (
          <li key={c.key} className="flex gap-2.5 text-[13px] leading-[18px]">
            <span className={cn("mt-px grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full", tone)}><Icon aria-hidden strokeWidth={2.75} className="h-3 w-3" /><span className="sr-only">{says}: </span></span>
            <span className="min-w-0 flex-1">
              <span className="font-semibold">{c.title}</span>
              <span className={cn("block break-words", c.state === "fail" ? "text-destructive" : "text-muted-foreground")}>{c.detail}</span>
            </span>
            {act && <button type="button" onClick={() => act(c.code!)} aria-label={`${c.state === "fail" ? "Acknowledge" : "Undo"}: ${c.title}`} className="h-fit shrink-0 text-xs font-semibold text-primary hover:underline">{c.state === "fail" ? "Acknowledge" : "Undo"}</button>}
          </li>
        );
      })}
    </ul>
  );
}

function advice(facts: JobFacts, checks: Check[]): { title: string; reason: string } {
  if (unreadChecks(facts).length) return { title: "Don't decide yet", reason: "Some records didn't load, so these checks aren't complete." };
  const fails = checks.filter((c) => c.state === "fail");
  if (fails.length) {
    const unsigned = fails.length === 1 && fails[0].key === "missing_customer_signature";
    return {
      title: "Review the POD, then decide",
      reason: unsigned ? "If the customer can't sign now, you can acknowledge that and still close the job. The gap stays on the record." : "Fix what you can first. Anything you acknowledge stays on the record as missing.",
    };
  }
  const looks = checks.some((c) => c.state === "look");
  return { title: looks ? "Look at the marked items, then review the POD" : "Review the POD and close it", reason: "Closing happens on the POD page, once you confirm it." };
}

export function ChecksCard({ facts, checks, podHref, onAcknowledge, onUndo }: {
  facts: JobFacts; checks: Check[]; podHref: string; onAcknowledge: (code: string) => void; onUndo: (code: string) => void;
}) {
  const review = facts.stage === "review";
  return (
    <Card title={review ? "Closing checks" : "Records"} side={<span className="text-xs text-muted-foreground">{checkCount(checks)}</span>}>
      <CheckList checks={checks} onAcknowledge={review ? onAcknowledge : undefined} onUndo={review ? onUndo : undefined} />
      <div className="mt-4">
        {review ? <Suggestion {...advice(facts, checks)}><Go to={podHref} main={!unreadChecks(facts).length}>Review POD</Go></Suggestion> : <Go to={podHref}>Open POD</Go>}
      </div>
    </Card>
  );
}
