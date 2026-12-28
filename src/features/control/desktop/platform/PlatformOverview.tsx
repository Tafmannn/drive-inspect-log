import { SystemHealth } from "@/features/health/SystemHealth";
/**
 * Super Admin on a desktop (1024px and up). It answers three things in order:
 * which organisation needs something, what has gone wrong today, and what has
 * been changed. Whatever is selected opens at the side.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { textLink } from "../job/parts";
import { plural } from "../planTime";
import { ChangePanel, ChangeTable } from "./ChangeViews";
import { findChanges } from "./changes";
import { platformHeadline } from "./orgHealth";
import { OrgPanel, OrgTable } from "./OrgViews";
import { Choice, Failed, Loading, Page, PanelLoading } from "./parts";
import { CHANGE_CHOICES, type Which } from "./paths";
import { ProblemPanel, ProblemTable } from "./ProblemViews";
import { useChanges, useOrgLines, useOrgNames, useProblems, useToday } from "./usePlatform";
import { momentIn } from "./when";

const ORGS = 6;
const PROBLEMS = 5;
const CHANGES = 6;

export function PlatformOverview() {
  const { nowMs, today } = useToday();
  const orgs = useOrgLines();
  const problems = useProblems();
  const { changes, ...log } = useChanges();
  const orgName = useOrgNames();
  const [picked, setPicked] = useState<{ kind: "org" | "problem" | "change"; id: string } | null>(null);
  const [which, setWhich] = useState<Which>("all");

  const lines = orgs.lines ?? [];
  const shownChanges = findChanges(changes ?? [], { accessAndMoney: which === "key", orgId: null, search: "" }, orgName).slice(0, CHANGES);
  const problem = picked?.kind === "problem" ? problems.today.find((p) => p.key === picked.id) : undefined;
  const change = picked?.kind === "change" ? changes?.find((c) => c.id === picked.id) : undefined;
  // Until something else is picked, or once it has gone, the most urgent organisation is open.
  const org = problem || change ? undefined : lines.find((l) => picked?.kind === "org" && l.id === picked.id) ?? lines[0];
  const head = orgs.failed ? { title: "Super Admin", detail: "" } : orgs.loading || !orgs.lines ? { title: "Checking every organisation", detail: "" } : platformHeadline(lines);
  const missing = [
    ...orgs.missing, ...log.missing,
    ...(problems.stale ? [{ text: "Problems couldn't be refreshed. This is the last list that loaded.", retry: problems.retry }] : []),
  ];
  const latest = problems.week.reduce<string | null>((max, p) => (p.kind.effect === "open" && (!max || p.last > max) ? p.last : max), null);

  return (
    <Page
      title={head.title} detail={head.detail} missing={missing} panelLabel="Selected"
      panel={problem ? <ProblemPanel key={problem.key} problem={problem} today={today} nowMs={nowMs} /> : change ? <ChangePanel change={change} today={today} nowMs={nowMs} /> : org && !orgs.loading ? <OrgPanel line={org} /> : orgs.loading ? <PanelLoading /> : null}
    >
      <SystemHealth />
      {orgs.failed ? <Failed noun="organisations" retry={orgs.retry} /> : orgs.loading || !orgs.lines ? <Loading rows={3} row="h-12" /> : (
        <OrgTable
          lines={lines.slice(0, ORGS)} today={today} selected={org?.id ?? null} onSelect={(id) => setPicked({ kind: "org", id })}
          side={lines.length > ORGS ? <Link to="/super-admin/orgs" className={textLink}>See all {lines.length}</Link> : lines.length > 1 ? "Most urgent first" : null}
        />
      )}

      {problems.failed ? <Failed noun="problems" retry={problems.retry} /> : problems.loading ? <Loading rows={2} /> : (
        <ProblemTable
          title="Problems today" side="Repeats are grouped together" problems={problems.today.slice(0, PROBLEMS)} today={today} nowMs={nowMs}
          selected={problem?.key ?? null} onSelect={(id) => setPicked({ kind: "problem", id })}
          empty={latest ? `Nothing has gone wrong today. The last one was ${momentIn(latest, today)}.` : problems.week.length ? "Nothing has gone wrong today." : "Nothing has gone wrong in the last 7 days."}
          foot={problems.week.length > 0 && <Link to="/super-admin/errors" className={textLink}>{problems.today.length > PROBLEMS ? `See all ${problems.today.length} from today, and the last 7 days` : `See the last 7 days, ${plural(problems.week.length, "problem")}`}</Link>}
        />
      )}

      {log.failed ? <Failed noun="changes" retry={log.retry} /> : log.loading ? <Loading rows={4} /> : (
        <ChangeTable
          title="Recent changes" side={<Choice<Which> label="Which changes" options={CHANGE_CHOICES} value={which} onChange={setWhich} />} changes={shownChanges} today={today} nowMs={nowMs}
          selected={change?.id ?? null} onSelect={(id) => setPicked({ kind: "change", id })}
          empty={which === "key" ? "No changes to access or money yet." : "No changes recorded yet."}
          foot={(changes?.length ?? 0) > CHANGES && <Link to="/super-admin/audit" className={textLink}>See all changes</Link>}
        />
      )}
    </Page>
  );
}
