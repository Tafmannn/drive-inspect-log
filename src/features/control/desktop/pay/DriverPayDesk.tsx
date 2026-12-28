import { jobDateIssue } from "@/features/driver-pay/jobDateIssue";
/**
 * Driver Pay on a desktop. What is waiting comes first, and pay plans and
 * expense claims are dealt with beside their list. The money forms are the
 * ones the phone uses, so every check and record stays the same.
 */
import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { UKPlate } from "@/components/UKPlate";
import { DateInput } from "@/components/ui/date-input";
import { useAuth } from "@/context/AuthContext";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import { cn } from "@/lib/utils";
import { useQuery } from "@tanstack/react-query";
import { PaySection } from "@/features/driver-pay/PaySection";
import { DraftAutomation } from "@/features/driver-pay/components/AutomationPanel";
import { FinanceAlertsPanel } from "@/features/driver-pay/components/Batch05Controls";
import { ExpenseApproval, FundingReview } from "@/features/driver-pay/components/ExpensesPanel";
import { PlanReview } from "@/features/driver-pay/components/OverviewPanel";
import { isDated, usePayOrganisations, usePayWorkspace } from "@/features/driver-pay/usePayWorkspace";
import { driverName, formatMinor, londonDate, monthStart, payRpc, type Driver, type Expense, type JobCost, type ReviewTask } from "@/features/driver-pay/workspaceApi";
import "@/features/driver-pay/driverPay.css";
import { Fact, Facts, Suggestion } from "../JobAdvice";
import { Act, Go } from "../job/parts";
import { plural } from "../planTime";
import { Failed, Filter, Loading, Page, Pair, PanelLoading, PanelSection, Pick, TableCard, type Column } from "../platform/parts";
import { TONE } from "../platform/paths";
import { useListAddress } from "../platform/useListAddress";
import { dayText } from "../platform/when";
import { JobHeading } from "../records/JobHeading";
import { byClaim, byPlanNeed, byUrgency, claimHeadline, claimText, fundedText, INBOX_LIMIT, PLAN_TEXT, planFacts, planHeadline, planState, sectionFor, sectionHeadline, SECTIONS, SHOW_PLANS, taskKey, todo, todoAddress, waiting, type Section } from "./pay";
import "./pay.css";

type Address = ReturnType<typeof useListAddress>;
interface Desk { org: string; drivers: Driver[]; refresh: () => void; address: Address; today: string }

const Person = ({ name }: { name: string }) => <span className={cn("line-clamp-2 break-words", name === "Unassigned" && "text-muted-foreground")}>{name === "Unassigned" ? "No driver" : name}</span>;
const matches = (search: string, ...words: (string | null | undefined)[]) => { const q = search.trim().toLowerCase(); return !q || words.join(" ").toLowerCase().includes(q) || words.join("").toLowerCase().replace(/\s/g, "").includes(q.replace(/\s/g, "")); };

/** The money forms, in the panel. */
const Form = ({ children }: { children: ReactNode }) => <div className="pay-shell pay-desk pay-desk--panel border-t px-5 py-[18px]">{children}</div>;

function TodoPanel({ task, desk }: { task: ReviewTask; desk: Desk }) {
  const t = todo(task);
  const claim = ["job", "expense", "check"].includes(task.kind) ? "" : "It opens the section. Find it there by driver and date.";
  return (
    <>
      <PanelSection>
        <h3 className="text-[17px] font-semibold leading-6 tracking-[-0.01em]">{t.what}</h3>
        <dl className="space-y-2">
          {task.kind !== "check" && <Pair label="Driver">{driverName(desk.drivers, task.driver_profile_id)}</Pair>}
          <Pair label={task.kind === "settlement" ? "Approved" : task.kind === "draft" ? "Period starts" : task.kind === "check" ? "Last checked" : "Date"}>{task.service_date ? dayText(task.service_date, desk.today) : "Not recorded"}</Pair>
        </dl>
        <Suggestion title={t.button} reason={[t.why, claim].filter(Boolean).join(" ")}><Act main onClick={() => desk.address.put({ show: "", search: "", ...todoAddress(task) }, true)}>{t.button}</Act></Suggestion>
      </PanelSection>
      {task.kind === "job" && <PanelSection title="The job"><Go to={`/jobs/${task.source_id}?from=${encodeURIComponent(desk.address.from)}`}>Open job</Go></PanelSection>}
    </>
  );
}

function todoView(tasks: ReviewTask[], desk: Desk, picked: string | null, pick: (id: string) => void) {
  const { params, search, setSearch, show } = desk.address;
  const kind = params.get("show") ?? "";
  const kinds = [...new Set(tasks.map((t) => todo(t).what))];
  const rows = tasks.filter((t) => (!kind || todo(t).what === kind) && matches(search, driverName(desk.drivers, t.driver_profile_id), todo(t).what)).sort(byUrgency);
  const current = rows.find((t) => taskKey(t) === picked) ?? rows[0];
  const columns: Column<ReviewTask>[] = [
    { label: "What", cell: (t) => <span className="block"><span className={cn("block text-sm font-semibold leading-[19px]", todo(t).tone === "danger" && TONE.danger)}>{todo(t).what}</span></span> },
    { label: "Driver", width: "w-[30%]", cell: (t) => <Person name={driverName(desk.drivers, t.driver_profile_id)} /> },
    { label: "Date", width: "w-[132px]", cell: (t) => t.service_date ? dayText(t.service_date, desk.today) : <span className="text-muted-foreground">Not recorded</span> },
  ];
  const table = tasks.length > 0 && (
    <TableCard title="To do" rows={rows} rowId={taskKey} columns={columns} name={(t) => `${todo(t).what}, ${driverName(desk.drivers, t.driver_profile_id)}`} selected={current ? taskKey(current) : null} onSelect={pick}
      side={<div className="flex flex-wrap items-center gap-2"><Filter label="Find a driver" value={search} onChange={setSearch} />{kinds.length > 1 && <Pick label="Which things" value={kind} onChange={(v) => show({ show: v })} options={[["", "Everything"], ...kinds.map((k) => [k, k] as const)]} />}</div>}
      foot={tasks.length >= INBOX_LIMIT ? `This list stops at the ${INBOX_LIMIT} oldest. More will show as you clear these.` : undefined}
      empty="Nothing matches." />
  );
  return { table, panel: !tasks.length ? null : current ? <TodoPanel key={taskKey(current)} task={current} desk={desk} /> : undefined };
}

function PlanPanel({ job, desk }: { job: JobCost; desk: Desk }) {
  const state = planState(job);
  return (
    <>
      <PanelSection><JobHeading from={desk.address.from} job={{ id: job.id, reg: job.vehicle_reg, number: job.reference }} /></PanelSection>
      <PanelSection>
        <h3 className="text-[17px] font-semibold leading-6 tracking-[-0.01em]">{PLAN_TEXT[state]}</h3>
        <Facts>{planFacts(job).map((f) => <Fact key={f.text} tone={f.tone}>{f.text}</Fact>)}</Facts>
        {!job.driver_profile_id ? <Suggestion title="Choose a driver first" reason="The plan fixes the driver's agreed rate, so the job needs one."><Go to={`/jobs/${job.id}?from=${encodeURIComponent(desk.address.from)}`} main>Open job</Go></Suggestion>
          : state === "norate" && <Suggestion title="Check the driver's agreement" reason="Set the plan again below once an agreement covers this job."><Act main onClick={() => desk.address.put({ section: "agreements", item: "", show: "", search: "" }, true)}>Open Agreements</Act></Suggestion>}
      </PanelSection>
      {(job.direct_earnings.length > 0 || job.logged_expenses.length > 0) && (
        <PanelSection title="So far">
          <dl className="space-y-2">
            {job.direct_earnings.map((m) => <Pair key={`e${m.currency}${m.currency_exponent}`} label="Pay approved">{formatMinor(m)}</Pair>)}
            {job.logged_expenses.map((m) => <Pair key={`x${m.currency}`} label="Expenses recorded">{m.currency === "GBP" ? "£" : `${m.currency} `}{m.amount}</Pair>)}
          </dl>
          <p className="text-xs text-muted-foreground">Day and retainer pay is not counted here.</p>
        </PanelSection>
      )}
      <Form><PlanReview key={job.id + job.run_id} org={desk.org} job={job} drivers={desk.drivers} refresh={desk.refresh} /></Form>
    </>
  );
}

function planView(jobs: JobCost[], desk: Desk, picked: string | null, pick: (id: string) => void) {
  const { params, search, setSearch, show } = desk.address;
  const which = SHOW_PLANS.find(([k]) => k === params.get("show"))?.[0] ?? "";
  const rows = jobs.filter((j) => (!which || planState(j) === which) && matches(search, j.vehicle_reg, j.reference, driverName(desk.drivers, j.driver_profile_id))).sort(byPlanNeed);
  const current = rows.find((j) => j.id === picked) ?? rows[0];
  const columns: Column<JobCost>[] = [
    { label: "Vehicle", width: "w-[148px]", cell: (j) => <UKPlate reg={j.vehicle_reg} size="table" /> },
    { label: "Driver", cell: (j) => <><Person name={driverName(desk.drivers, j.driver_profile_id)} /><span className="block text-xs text-muted-foreground">{j.job_date ? dayText(j.job_date, desk.today) : "No date"}</span></> },
    { label: "Route", width: "w-[92px]", className: "cc-plat__org", cell: (j) => j.planned_miles == null ? <span className="text-muted-foreground">Not known</span> : <span className="whitespace-nowrap tabular-nums">{Number(j.planned_miles).toLocaleString("en-GB",{maximumFractionDigits:4})} mi</span> },
    { label: "Pay approved", width: "w-[112px]", className: "cc-plat__setup", cell: (j) => j.direct_earnings.length ? j.direct_earnings.map((m) => <span key={`${m.currency}${m.currency_exponent}`} className="block tabular-nums">{formatMinor(m)}</span>) : <span className="text-muted-foreground">None yet</span> },
    { label: "Plan", width: "w-[128px]", cell: (j) => { const s = planState(j); return <span className={cn("font-semibold", s === "ready" ? TONE.success : s === "none" ? TONE.warning : TONE.danger)}>{PLAN_TEXT[s]}</span>; } },
  ];
  const table = jobs.length > 0 && (
    <TableCard title="Jobs" rows={rows} rowId={(j) => j.id} columns={columns} name={(j) => `Pay plan for ${j.vehicle_reg}`} href={(j) => `/jobs/${j.id}?from=${encodeURIComponent(desk.address.from)}`} selected={current?.id ?? null} onSelect={pick}
      side={<div className="flex flex-wrap items-center gap-2"><Filter label="Find a job" value={search} onChange={setSearch} /><Pick label="Which jobs" value={which} onChange={(v) => show({ show: v })} options={[...SHOW_PLANS]} /></div>}
      empty={search.trim() ? `No job matches “${search.trim()}”.` : "No jobs like this on these dates."} />
  );
  return { table, panel: !jobs.length ? null : current ? <PlanPanel key={current.id} job={current} desk={desk} /> : undefined };
}

function ClaimPanel({ claim, desk }: { claim: Expense; desk: Desk }) {
  return (
    <>
      <PanelSection>
        <h3 className="text-[17px] font-semibold leading-6 tracking-[-0.01em]">{claim.job_reference} {claim.category}, {claim.currency === "GBP" ? "£" : `${claim.currency} `}{claim.amount}</h3>
        <Facts>
          {claim.receipt_count ? <Fact tone="ok">{plural(claim.receipt_count, "receipt")} on file</Fact> : <Fact tone="alert">No receipt on file</Fact>}
          <Fact tone={claim.funded_by === "driver_personal" ? "ok" : claim.funded_by === "unknown" ? "alert" : "none"}>{claim.funded_by === "driver_personal" ? "The driver paid for it" : claim.funded_by === "unknown" ? "Who paid is not recorded" : `Paid by: ${fundedText(claim.funded_by).toLowerCase()}`}</Fact>
          {!claim.segment_ids.length && claim.state==="pending_review" && <Fact tone="alert">The job has no pay plan, so this can't be approved yet</Fact>}
        </Facts>
        <dl className="space-y-2">
          <Pair label="Driver">{driverName(desk.drivers, claim.driver_profile_id)}</Pair>
          <Pair label="Date">{dayText(claim.date, desk.today)}</Pair>
          {claim.approval && <Pair label="Approved to pay back">{formatMinor(claim.approval)}</Pair>}
        </dl>
        <Go to={`/jobs/${claim.job_id}?from=${encodeURIComponent(desk.address.from)}`}>Open job and receipts</Go>
      </PanelSection>
      {claim.funded_by==="unknown"?<Form><FundingReview key={claim.id} org={desk.org} expense={claim} drivers={desk.drivers} refresh={desk.refresh}/></Form>:waiting(claim) && <Form><ExpenseApproval key={claim.id} org={desk.org} expense={claim} refresh={desk.refresh} /></Form>}
    </>
  );
}

function claimView(claims: Expense[], desk: Desk, picked: string | null, pick: (id: string) => void) {
  const { params, search, setSearch, show } = desk.address;
  const which = params.get("show") ?? "";
  const rows = claims.filter((e) => (!which || (which === "waiting") === waiting(e)) && matches(search, driverName(desk.drivers, e.driver_profile_id), e.job_reference??"", e.category)).sort(byClaim);
  const current = rows.find((e) => e.id === picked) ?? rows[0];
  const columns: Column<Expense>[] = [
    { label: "Claim", cell: (e) => <span className="block text-sm font-semibold leading-[19px]">{e.category}</span> },
    { label: "Driver", width: "w-[26%]", cell: (e) => <><Person name={driverName(desk.drivers, e.driver_profile_id)} /><span className="block text-xs text-muted-foreground">{dayText(e.date, desk.today)}</span></> },
    { label: "Paid by", width: "w-[116px]", className: "cc-plat__setup", cell: (e) => <span className={cn(e.funded_by === "unknown" && TONE.warning)}>{fundedText(e.funded_by)}</span> },
    { label: "Amount", width: "w-[104px]", cell: (e) => <><span className="block font-semibold tabular-nums">{e.currency === "GBP" ? "£" : `${e.currency} `}{e.amount}</span>{!e.receipt_count && <span className={cn("block text-xs", TONE.warning)}>No receipt</span>}</> },
    { label: "State", width: "w-[116px]", cell: (e) => <span className={cn("font-semibold", waiting(e) && TONE.warning)}>{claimText(e)}</span> },
  ];
  const table = (
    <TableCard title="Claims, waiting first" rows={rows} rowId={(e) => e.id} columns={columns} name={(e) => `${e.category} claim by ${driverName(desk.drivers, e.driver_profile_id)}`} selected={current?.id ?? null} onSelect={pick}
      side={<div className="flex flex-wrap items-center gap-2"><Filter label="Find a claim" value={search} onChange={setSearch} /><Pick label="Which claims" value={which} onChange={(v) => show({ show: v })} options={[["", "All claims"], ["waiting", "To check"], ["other", "Dealt with"]]} /></div>}
      empty={claims.length ? "No claims like this." : "No driver has claimed an expense."} />
  );
  return { table, panel: !claims.length ? null : current ? <ClaimPanel key={current.id} claim={current} desk={desk} /> : undefined };
}

function SectionRow({ current, waiting: count, address }: { current: Section; waiting?: number; address: Address }) {
  const link = (s: Section) => {
    const next = new URLSearchParams();
    const org = address.params.get("org");
    if (org) next.set("org", org);
    if (s.key) next.set("section", s.key);
    if (isDated(s.tab)) for (const k of ["from", "to"]) { const v = address.params.get(k); if (v) next.set(k, v); }
    return `/control/driver-pay${next.size ? `?${next}` : ""}`;
  };
  return (
    <nav aria-label="Driver Pay sections">
      <ul className="-mx-2.5 flex flex-wrap gap-1">
        {SECTIONS.map((s) => {
          return (
            <li key={s.key}>
              <Link to={link(s)} aria-current={s === current ? "page" : undefined} className={cn("block rounded-md px-2.5 py-1.5 text-[13px] font-semibold leading-[18px] transition-colors", s === current ? "bg-primary-soft text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
                {s.label}{!s.key && !!count && <span className="ml-1.5 tabular-nums">{count >= INBOX_LIMIT ? `${INBOX_LIMIT}+` : count}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

const DATE = "h-[34px] w-[142px] text-[13px]";

function Workspace({ org, orgName, isSuperAdmin, address, orgPick }: { org: string; orgName: string; isSuperAdmin: boolean; address: Address; orgPick: ReactNode }) {
  const { params, put } = address;
  const today = londonDate();
  const section = sectionFor(params.get("section"));
  const from = params.get("from") ?? monthStart(today), to = params.get("to") ?? today;
  const dateIssue = jobDateIssue(from, to);
  // The agreement steps take over the page, so nothing else can be pressed half way through.
  const [focus, setFocus] = useState(false);
  const { refresh, drivers, jobs, inbox } = usePayWorkspace(org, section.tab, from, to);
  const claims = useQuery({ queryKey: ["driver-pay", org, "expenses", ""], enabled: section.key === "expenses", queryFn: () => payRpc("driver_pay_list_expense_reviews", { p_org_id: org, p_driver_profile_id: null }) });
  const [picked, setPicked] = useState<{ in: string; id: string } | null>(null);
  const chosen = picked?.in === section.key ? picked.id : params.get("item");
  const pick = (id: string) => setPicked({ in: section.key, id });

  const desk: Desk = { org, drivers: drivers.data ?? [], refresh, address, today };
  const known = inbox.data;
  const blocked = isDated(section.tab) && !!dateIssue;

  function sectionQuery() {
    switch (section.key) {
      case "": return inbox;
      case "jobs": return jobs;
      case "expenses": return claims;
      default: return null;
    }
  }
  const own = sectionQuery();
  function queryState() {
    const need = [drivers, ...(own ? [own] : []), ...(section.key === "earnings" ? [jobs] : [])];
    const failed = need.find(q => q.isError && !q.data);
    const loading = !failed && !blocked && need.some(q => !q.data);
    const stale = [...need, ...(section.key ? [inbox] : [])].filter(q => q.isError && q !== failed);
    return { need, failed, loading, stale };
  }
  const { need, failed, loading, stale } = queryState();

  function listView() {
    if (failed || loading || blocked) return null;
    switch (section.key) {
      case "": return todoView(inbox.data!, desk, chosen, pick);
      case "jobs": return planView(jobs.data!, desk, chosen, pick);
      case "expenses": return claimView(claims.data!, desk, chosen, pick);
      default: return null;
    }
  }
  const view = listView();

  function heading() {
    if (section.key === "jobs") return jobs.data && !blocked ? planHeadline(jobs.data) : "Pay plans";
    if (section.key === "expenses" && claims.data) return claimHeadline(claims.data);
    return sectionHeadline(section, known);
  }

  function refreshWarnings() {
    if (!stale.length) return [];
    const text = section.key && inbox.isError && !inbox.data
      ? "What is waiting couldn't be loaded, so no count is shown."
      : "Some of this couldn't be refreshed. It is the last that loaded.";
    return [{ text, retry: () => Promise.all(stale.map(q => q.refetch())) }];
  }

  function selectionPanel() {
    if (!own || failed || blocked) return null;
    if (loading) return <PanelLoading />;
    return view?.panel ?? null;
  }

  function failedLabel() {
    if (failed === drivers) return "drivers";
    if (failed === inbox) return "what is waiting";
    if (failed === claims) return "expense claims";
    return "jobs";
  }

  function sectionBody() {
    if (blocked) return <p role="alert" className={cn("text-[13px]", TONE.danger)}>{dateIssue}</p>;
    if (failed) return <Failed noun={failedLabel()} retry={() => Promise.all(need.filter(q => q.isError).map(q => q.refetch()))} />;
    if (loading) return <Loading rows={5} row="h-12" />;
    if (view) return view.table;
    return <div className={cn("pay-shell pay-desk", focus && "pay-focus")} data-section={section.key}><PaySection key={section.key} tab={section.tab} org={org} orgName={orgName} isSuperAdmin={isSuperAdmin} drivers={drivers.data!} jobs={jobs.data} range={{ from, to }} refresh={refresh} setFocus={setFocus} /></div>;
  }

  return (
    <div className={cn("contents", focus && "pay-desk--focus")}>
      <Page
        title={heading()} detail={[orgName, section.detail].filter(Boolean).join(". ")} panelLabel={own ? "Selected" : undefined}
        missing={refreshWarnings()}
        tools={!focus && <>
          {orgPick}
          <Act onClick={refresh}>Refresh</Act>
        </>}
        panel={selectionPanel()}
      >
        {!focus && <SectionRow current={section} waiting={known?.length} address={address} />}
        {!focus && isDated(section.tab) && <fieldset aria-label="Job dates" className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
            Jobs from <DateInput aria-label="Jobs from" value={from} max={to} onChange={(e) => put({ from: e.target.value })} className={DATE} /> to
            <DateInput aria-label="Jobs to" value={to} min={from} onChange={(e) => put({ to: e.target.value })} className={DATE} />
          </fieldset>}
        {sectionBody()}
        {!section.key && drivers.data && <div className="pay-shell pay-desk space-y-4">
          <DraftAutomation org={org} drivers={drivers.data} refresh={refresh} isSuperAdmin={isSuperAdmin} />
          {isSuperAdmin && <FinanceAlertsPanel org={org} drivers={drivers.data} />}
        </div>}
      </Page>
    </div>
  );
}

export function DriverPayDesk() {
  const { user, isAdmin, isSuperAdmin } = useAuth();
  const flag = useFeatureFlag("DRIVER_PAY_ENABLED");
  const address = useListAddress();
  const orgs = usePayOrganisations();
  if (flag.loading && !flag.enabled) return <Page title="Driver Pay"><Loading rows={5} row="h-12" /></Page>;
  if (flag.unavailable) return <Page title="Driver Pay">
    <p role="alert">We couldn’t check whether Driver Pay is available.</p>
    <Act onClick={flag.retry}>Try again</Act>
  </Page>;
  if (!flag.enabled) return <Page title="Driver Pay is switched off" detail={isSuperAdmin ? "Turn it on in the Super Admin settings to use it." : "A super admin can turn it on."}>{isSuperAdmin && <Go to="/super-admin/settings" main>Open settings</Go>}</Page>;
  if (!isAdmin && !isSuperAdmin) return <Page title="Driver Pay" detail="Only office staff can open this." />;
  if (orgs.isError && !orgs.data) return <Page title="Driver Pay"><Failed noun="your organisation" retry={orgs.refetch} /></Page>;
  if (!orgs.data) return <Page title="Driver Pay"><Loading rows={5} row="h-12" /></Page>;
  // A super admin always chooses. Nothing is opened for them.
  const org = orgs.data.find((o) => o.id === (isSuperAdmin ? address.params.get("org") : orgs.data[0]?.id));
  if (!org) return (
    <Page title="Whose driver pay?" detail="Choose an organisation. Nothing opens until you do.">
      {orgs.data.length ? (
        <ul className="max-w-[560px] divide-y overflow-hidden rounded-[14px] border bg-card [box-shadow:var(--shadow-card)]">
          {orgs.data.map((o) => <li key={o.id}><Link to={`?org=${encodeURIComponent(o.id)}`} className="block break-words px-4 py-3 text-sm font-semibold transition-colors hover:bg-muted/50">{o.name}</Link></li>)}
        </ul>
      ) : <p className="text-[13px] text-muted-foreground">There are no organisations yet.</p>}
    </Page>
  );
  const orgPick = isSuperAdmin && <Pick label="Organisation" value={org.id} onChange={(v) => address.put({ org: v, item: "", search: "", show: "" }, true)} options={orgs.data.map((o) => [o.id, o.name] as const)} />;
  return <Workspace key={`${user?.id}:${org.id}`} org={org.id} orgName={org.name} isSuperAdmin={isSuperAdmin} address={address} orgPick={orgPick} />;
}
