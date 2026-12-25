/** Records and documents that are missing or ending, then the inspections and damage behind the finished jobs. */
import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { UKPlate } from "@/components/UKPlate";
import { useAttentionData } from "@/features/attention/hooks/useAttentionData";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import {
  COMPLIANCE_PERIODS, DEFAULT_COMPLIANCE_PERIOD, isCompliancePeriod, useComplianceKpis, useDamageReports, useJobsMissingInspections, useRecentInspections,
  type DamageReportRow, type MissingInspectionJobRow, type RecentInspectionRow,
} from "../../hooks/useControlComplianceData";
import { jobHref, withFrom } from "../decisions";
import { Fact, Facts, Suggestion } from "../JobAdvice";
import { Go } from "../job/parts";
import { momentText } from "../jobs/jobLines";
import { plural } from "../planTime";
import { Choice, Failed, Loading, Page, PanelLoading, PanelSection, Pick, TableCard, type Column } from "../platform/parts";
import { TONE } from "../platform/paths";
import { useListAddress } from "../platform/useListAddress";
import { useToday, type Missing } from "../platform/usePlatform";
import { momentIn } from "../platform/when";
import { JobHeading } from "../records/JobHeading";
import { ABOUT, checkLines, complianceHeadline, damageText, inspectionSentence, missingText, type CheckLine } from "./compliance";

const ALERTS = { scope: "org", filters: { severity: "all", category: "compliance", orgId: "all", dateFrom: "", dateTo: "" } } as const;
const VIEWS = [["records", "Records"], ["jobs", "Finished jobs"], ["inspections", "Inspections"], ["damage", "Damage"]] as const;
type View = (typeof VIEWS)[number][0];
const MISSING_LIMIT = 50;

function useClientNames(needed: boolean) {
  return useQuery({
    queryKey: ["control", "clients", "names"], enabled: needed, staleTime: 300_000,
    queryFn: async () => {
      const { data, error } = await supabase.from("clients").select("id, name, company");
      if (error) throw error;
      return new Map((data ?? []).map((c) => [c.id, c.company?.trim() || c.name] as const));
    },
  }).data;
}

/** One list on this page with the panel for whichever row is selected. */
interface Shown { list: ReactNode; panel: ReactNode }

const plate = (reg: string) => <UKPlate reg={reg} size="table" />;

function RecordPanel({ line, from }: { line: CheckLine; from: string }) {
  const [first, ...rest] = line.items;
  return (
    <PanelSection>
      <p className="text-xs text-muted-foreground">{ABOUT[line.about]}</p>
      <h3 className="!mt-0.5 break-words text-[17px] font-semibold leading-6 tracking-[-0.01em]">{line.name}</h3>
      <Facts>{line.items.map((i) => <Fact key={i.id} tone={i.tone === "muted" ? "none" : "alert"}>{i.text}{i.detail && <span className="block text-muted-foreground">{i.detail}</span>}</Fact>)}</Facts>
      <Suggestion title={line.about === "job" ? "Open the job and check it" : rest.length ? "Put these right on their record" : "Put this right on their record"} reason={line.about === "driver" ? "Their details and documents are all in one place." : undefined}>
        <Go to={withFrom(first.to, from)} main>{first.to.includes("/complete") ? "Update their licence" : line.about === "job" ? "Open job" : "Open record"}</Go>
        {first.to !== line.to && <Go to={withFrom(line.to, from)}>Open record</Go>}
      </Suggestion>
    </PanelSection>
  );
}

export function Compliance() {
  const { today } = useToday();
  const { params, put, from } = useListAddress();
  const [picked, setPicked] = useState<string | null>(null);
  const period = isCompliancePeriod(params.get("period")) ? params.get("period") as typeof DEFAULT_COMPLIANCE_PERIOD : DEFAULT_COMPLIANCE_PERIOD;
  const view: View = VIEWS.find(([v]) => v === params.get("show"))?.[0] ?? "records";
  const alerts = useAttentionData(ALERTS);
  const kpis = useComplianceKpis(period);
  const jobs = useJobsMissingInspections(period);
  const inspections = useRecentInspections();
  const damage = useDamageReports();
  const exceptions = alerts.data?.exceptions;
  const names = useClientNames(!!exceptions?.some((e) => e.actionRoute.startsWith("/control/clients/")));
  const lines = useMemo(() => (exceptions ? checkLines(exceptions, names) : null), [exceptions, names]);
  const word = COMPLIANCE_PERIODS.find((p) => p.value === period)!.label.toLowerCase();

  function table<T>({ query, rows, noun, title, id, name, href, columns, empty, foot, panel }: {
    query: { isLoading: boolean; isError: boolean; refetch: () => unknown }; rows: T[] | null | undefined; noun: string; title: string;
    id: (r: T) => string; name: (r: T) => string; href: (r: T) => string; columns: Column<T>[]; empty: string; foot?: ReactNode; panel: (r: T) => ReactNode;
  }): Shown {
    if (query.isError && !rows) return { list: <Failed noun={noun} retry={query.refetch} />, panel: null };
    if (!rows) return { list: <Loading rows={5} row="h-10" />, panel: <PanelLoading /> };
    const current = rows.find((r) => id(r) === picked) ?? rows[0];
    return {
      list: <TableCard title={title} rows={rows} rowId={id} name={name} href={href} columns={columns} empty={empty} foot={foot} selected={current ? id(current) : null} onSelect={setPicked} side={side} />,
      panel: current ? <div key={id(current)}>{panel(current)}</div> : undefined,
    };
  }

  // The latest inspections and damage are the newest 20 whatever the period, so only finished jobs offer one.
  const side = view === "jobs" ? <Pick label="Period" value={period} onChange={(v) => put({ period: v === DEFAULT_COMPLIANCE_PERIOD ? "" : v })} options={COMPLIANCE_PERIODS.map((p) => [p.value, p.label] as const)} />
    : view === "records" ? undefined : "Newest first, up to 20";
  const partly = !!alerts.data?.incomplete;

  const shown: Record<View, () => Shown> = {
    records: () => table<CheckLine>({
      query: alerts, rows: lines, noun: "records to check", title: "Records to put right", id: (l) => l.id, name: (l) => `Open ${l.name}`, href: (l) => withFrom(l.to, from),
      empty: partly ? "Nothing found, but some checks didn't load." : "Nothing is missing, ended or ending in the next 60 days.",
      columns: [
        { label: "Who or what", width: "w-[34%]", cell: (l) => <><span className="line-clamp-2 break-words text-sm font-semibold leading-[19px]">{l.name}</span><span className="block text-xs text-muted-foreground">{ABOUT[l.about]}</span></> },
        { label: "What is wrong", cell: (l) => <><span className={cn("block break-words font-semibold", TONE[l.items[0].tone])}>{l.items[0].text}</span>{l.items.length > 1 && <span className="block text-xs text-muted-foreground">and {plural(l.items.length - 1, "more thing")}</span>}</> },
      ],
      panel: (l) => <RecordPanel line={l} from={from} />,
    }),
    jobs: () => table<MissingInspectionJobRow>({
      query: jobs, rows: jobs.data, noun: "finished jobs", title: "Finished without both inspections", id: (r) => r.id, name: (r) => `Open ${r.vehicle_reg}`, href: (r) => jobHref(r.id, from),
      empty: period === "all" ? "Every finished job has both inspections." : `Every job finished in the ${word} has both inspections.`,
      foot: jobs.data?.length === MISSING_LIMIT ? <span className="text-muted-foreground">The latest {MISSING_LIMIT} are listed. Choose a shorter period to see fewer.</span> : undefined,
      columns: [
        { label: "Vehicle", width: "w-[148px]", cell: (r) => plate(r.vehicle_reg) },
        { label: "What is missing", cell: (r) => <span className="font-semibold text-destructive">{missingText(r)}</span> },
        { label: "Finished", width: "w-[27%]", cell: (r) => momentText(r.completed_at, today) },
        { label: "Job", width: "w-[20%]", className: "cc-plat__org", cell: (r) => <span className="break-words text-muted-foreground">{r.job_number ?? "No number"}</span> },
      ],
      panel: (r) => <>
        <PanelSection><JobHeading from={from} job={{ id: r.id, reg: r.vehicle_reg, number: r.job_number }} /></PanelSection>
        <PanelSection>
          <h3 className="text-[15px] font-semibold leading-5">It finished {momentIn(r.completed_at, today)} without {r.missing_pickup && r.missing_delivery ? "either inspection" : missingText(r).toLowerCase()}</h3>
          <Facts><Fact tone={r.missing_pickup ? "alert" : "ok"}>The collection inspection is {r.missing_pickup ? "missing" : "in"}</Fact><Fact tone={r.missing_delivery ? "alert" : "ok"}>The delivery inspection is {r.missing_delivery ? "missing" : "in"}</Fact></Facts>
          <p className="text-[13px] leading-[18px] text-muted-foreground">Without both, there is less to show if the customer reports damage later.</p>
        </PanelSection>
      </>,
    }),
    inspections: () => table<RecentInspectionRow>({
      query: inspections, rows: inspections.data, noun: "inspections", title: "Latest inspections", id: (r) => r.id, name: (r) => `Open ${r.vehicle_reg}`, href: (r) => jobHref(r.job_id, from), empty: "No inspections yet.",
      columns: [
        { label: "Vehicle", width: "w-[148px]", cell: (r) => plate(r.vehicle_reg) },
        { label: "Taken at", cell: (r) => (r.type === "pickup" ? "Collection" : "Delivery") },
        { label: "Damage", cell: (r) => <span className={r.has_damage ? "font-semibold text-warning" : "text-muted-foreground"}>{r.has_damage ? "Damage noted" : "None noted"}</span> },
        { label: "When", width: "w-[27%]", cell: (r) => momentText(r.created_at, today) },
      ],
      panel: (r) => <>
        <PanelSection><JobHeading from={from} job={{ id: r.job_id, reg: r.vehicle_reg, vehicle: [r.vehicle_make, r.vehicle_model].filter(Boolean).join(" "), number: r.job_number }} /></PanelSection>
        <PanelSection>
          <h3 className="text-[15px] font-semibold leading-5">Inspected at {r.type === "pickup" ? "collection" : "delivery"} {momentIn(r.created_at, today)}</h3>
          <Facts><Fact tone={r.has_damage ? "alert" : "none"}>{r.has_damage ? "Damage was noted" : "No damage was noted"}</Fact></Facts>
          <div className="flex flex-wrap gap-2"><Go to={withFrom(`/jobs/${r.job_id}/pod`, from)}>See photos and POD</Go></div>
        </PanelSection>
      </>,
    }),
    damage: () => table<DamageReportRow>({
      query: damage, rows: damage.data, noun: "damage", title: "Latest damage noted", id: (r) => r.id, name: (r) => `Open the POD for ${r.vehicle_reg}`, href: (r) => (r.job_id ? withFrom(`/jobs/${r.job_id}/pod`, from) : from), empty: "No damage has been noted.",
      columns: [
        { label: "Vehicle", width: "w-[148px]", cell: (r) => plate(r.vehicle_reg) },
        { label: "Damage", cell: (r) => { const d = damageText(r); return <><span className="block break-words font-semibold">{d.where}</span><span className="block break-words text-xs text-muted-foreground">{d.what}</span></>; } },
        { label: "Noted at", width: "w-[18%]", className: "cc-plat__org", cell: (r) => (r.inspection_type === "pickup" ? "Collection" : r.inspection_type === "delivery" ? "Delivery" : "Not recorded") },
        { label: "When", width: "w-[25%]", cell: (r) => momentText(r.created_at, today) },
      ],
      panel: (r) => {
        const d = damageText(r);
        return <>
          {r.job_id && <PanelSection><JobHeading from={from} job={{ id: r.job_id, reg: r.vehicle_reg, number: r.job_number }} /></PanelSection>}
          <PanelSection>
            <h3 className="break-words text-[15px] font-semibold leading-5">{d.where}</h3>
            <Facts>
              <Fact tone="alert">{d.what}</Fact>
              <Fact tone="none">Noted {r.inspection_type === "pickup" ? "at collection " : r.inspection_type === "delivery" ? "at delivery " : ""}{momentIn(r.created_at, today)}</Fact>
              {r.notes && <Fact tone="none">{r.notes}</Fact>}
            </Facts>
            {r.job_id && <div className="flex flex-wrap gap-2"><Go to={withFrom(`/jobs/${r.job_id}/pod`, from)} main>See the photos</Go></div>}
          </PanelSection>
        </>;
      },
    }),
  };
  const { list, panel } = shown[view]();
  const missing: Missing[] = [];
  if (partly) missing.push({ text: "Some of the checks couldn't be loaded, so something ending may be missing here.", retry: alerts.refetch });
  else if (alerts.isError && view !== "records") missing.push({ text: "Records couldn't be checked, so something ending may be missing here.", retry: alerts.refetch });
  if (kpis.isError) missing.push({ text: "The inspection figures couldn't be loaded.", retry: kpis.refetch });
  const title = alerts.isLoading ? "Checking every record" : partly && !lines?.length ? "Nothing found so far." : complianceHeadline(lines);

  return (
    <Page title={title} detail={inspectionSentence(kpis.data, period === "all" ? "all" : word)} missing={missing} panelLabel="Selected item" panel={panel}
      tools={<Choice label="Show" options={VIEWS} value={view} onChange={(v) => { setPicked(null); put({ show: v === "records" ? "" : v }); }} />}>
      {list}
    </Page>
  );
}
