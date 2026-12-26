/** Delivered jobs the office has to check and close, whichever is missing evidence first. */
import { useEffect, useMemo, useState } from "react";
import { UKPlate } from "@/components/UKPlate";
import { ConfirmAction } from "@/features/users/components/ConfirmAction";
import { useRefetchOnFocus } from "@/hooks/useRefetchOnFocus";
import { cn } from "@/lib/utils";
import { selectClosureRows, useClosureReviewQueue } from "../../hooks/useClosureReview";
import { useConfirmReview } from "../../hooks/useConfirmReview";
import { resolvePodView } from "../../pages/pod/podView";
import { jobHref, withFrom } from "../decisions";
import { Button } from "@/components/ui/button";
import { Fact, Facts, quiet, small, Suggestion } from "../JobAdvice";
import { Go } from "../job/parts";
import { Failed, Filter, Loading, Page, PanelLoading, PanelSection, Pick, TableCard, type Column } from "../platform/parts";
import { TONE } from "../platform/paths";
import { useListAddress } from "../platform/useListAddress";
import { useToday } from "../platform/usePlatform";
import { JobHeading } from "../records/JobHeading";
import { byPodNeed, POD_CHOICES, podHeadline, podLine, type PodLine } from "./pod";

const REFETCH = [["closure-review-queue"]];

function Close({ line, main, busy, onClose }: { line: PodLine; main?: boolean; busy: boolean; onClose: () => void }) {
  return (
    <ConfirmAction
      title={`Close ${line.row.vehicle_reg}?`} confirm="Close job" onConfirm={onClose}
      description={line.lacking ? `It has no record of ${line.lacking.replace(/^a /, "a ").replace(" and a ", " or a ")}, and closing it won't add one. The job then counts as finished and can be invoiced.` : "The job then counts as finished and can be invoiced."}
      trigger={<Button type="button" size="sm" variant={main ? "default" : "outline"} className={main ? small : quiet} disabled={busy}>{busy ? "Closing" : line.lacking ? "Close it anyway" : "Close job"}</Button>}
    />
  );
}

function PodPanel({ line, from, busy, onClose }: { line: PodLine; from: string; busy: boolean; onClose: () => void }) {
  const { row, kind } = line;
  const pod = withFrom(`/jobs/${row.id}/pod`, from);
  const driver = row.resolvedDriverName;
  const close = <Close line={line} busy={busy} onClose={onClose} />;
  return (
    <>
      <PanelSection>
        <JobHeading from={from} job={{ id: row.id, reg: row.vehicle_reg, make: row.vehicle_make, vehicle: [row.vehicle_make, row.vehicle_model].filter(Boolean).join(" "), number: row.external_job_number, client: row.client_company || row.client_name }} />
      </PanelSection>
      <PanelSection>
        <h3 className="text-[17px] font-semibold leading-6 tracking-[-0.01em]">{line.headline}</h3>
        <Facts>
          {line.facts.map((f) => <Fact key={f.text} tone={f.tone}>{f.text}</Fact>)}
          <Fact tone={driver ? "ok" : "none"}>{driver ? `${driver} drove it to ${row.delivery_city || row.delivery_postcode}` : "No driver is recorded on it"}</Fact>
        </Facts>
        {kind === "inspection" ? (
          <Suggestion title={`Ask ${driver ?? "whoever delivered it"} for the delivery inspection`} reason="It holds the photos, readings and signatures from the drop.">
            <Go to={jobHref(row.id, from)} main>Open job</Go><Go to={`/inspection/${row.id}/delivery`}>Record it here</Go>
          </Suggestion>
        ) : kind === "signature" ? (
          <Suggestion title="Check the POD before you decide" reason="It shows the photos and who was there, which may explain the gap."><Go to={pod} main>Review POD</Go>{close}</Suggestion>
        ) : kind === "closed" ? <div className="flex flex-wrap gap-2"><Go to={pod}>See the POD</Go></div> : (
          <Suggestion title="Check the POD, then close the job" reason="Closing it is what lets you invoice it."><Go to={pod} main>Review POD</Go>{close}</Suggestion>
        )}
        {kind === "inspection" && <div className="flex flex-wrap gap-2">{close}</div>}
      </PanelSection>
    </>
  );
}

export function PodReview() {
  const { today, nowMs } = useToday();
  const { data, isLoading, isError, refetch } = useClosureReviewQueue();
  useRefetchOnFocus(REFETCH);
  const { params, put, search, setSearch, show, from } = useListAddress();
  const { onConfirm, confirmingId } = useConfirmReview("Job closed", "The job wasn't closed");
  const [picked, setPicked] = useState<string | null>(null);
  const view = resolvePodView(params);
  // Links from before the page was merged use ?filter=.
  useEffect(() => { if (params.has("filter")) put({ filter: "", view: view === "all" ? "" : view }); }, [params, put, view]);

  const lines = useMemo(
    () => selectClosureRows(data, view, search).map((r) => podLine(r, today, nowMs, data?.signaturesUnknown)).sort(byPodNeed),
    [data, view, search, today, nowMs],
  );
  const current = lines.find((l) => l.id === picked) ?? lines[0];
  const head = data ? podHeadline(data) : { title: isError ? "POD Review" : "Checking delivered jobs", detail: "" };
  const columns: Column<PodLine>[] = [
    { label: "Vehicle", width: "w-[148px]", cell: (l) => <UKPlate reg={l.row.vehicle_reg} size="table" /> },
    { label: "What it needs", cell: (l) => <><span className={cn("block font-semibold", TONE[l.tone])}>{l.title}</span><span className="block text-xs text-muted-foreground">{l.sub}</span></> },
    { label: "Delivered to", width: "w-[20%]", cell: (l) => <><span className="block break-words">{l.row.delivery_city || l.row.delivery_postcode}</span>{l.row.delivery_city && <span className="block text-xs text-muted-foreground">{l.row.delivery_postcode}</span>}</> },
    { label: "Driver", width: "w-[18%]", className: "cc-plat__org", cell: (l) => <span className={cn("break-words", !l.row.resolvedDriverName && "text-muted-foreground")}>{l.row.resolvedDriverName || "Not recorded"}</span> },
    { label: "Client", width: "w-[20%]", className: "cc-plat__setup", cell: (l) => { const c = l.row.client_company || l.row.client_name; return <span className={cn("line-clamp-2 break-words", !c && "text-muted-foreground")}>{c || "Not set"}</span>; } },
  ];
  const nothing = view === "recently_completed" ? "No jobs were closed in the last 7 days." : view === "all" ? "Nothing is waiting for review." : "No delivered jobs match this filter.";
  return (
    <Page
      title={head.title} detail={head.detail} panelLabel="Selected job"
      missing={isError && data ? [{ text: "Delivered jobs couldn't be refreshed. This is the last list that loaded.", retry: refetch }] : []}
      panel={isError && !data ? null : isLoading ? <PanelLoading /> : current ? <PodPanel key={current.id} line={current} from={from} busy={confirmingId === current.id} onClose={() => void onConfirm(current.row)} /> : undefined}
    >
      {isError && !data ? <Failed noun="delivered jobs" retry={refetch} /> : isLoading ? <Loading rows={5} row="h-12" /> : (
        <TableCard
          title={view === "recently_completed" ? "Closed jobs" : "Delivered jobs"} rows={lines} rowId={(l) => l.id} columns={columns}
          name={(l) => `Review the POD for ${l.row.vehicle_reg}`} href={(l) => withFrom(`/jobs/${l.id}/pod`, from)}
          selected={current?.id ?? null} onSelect={setPicked}
          side={(
            <div className="flex flex-wrap items-center gap-2">
              <Filter label="Find a job" value={search} onChange={setSearch} />
              <Pick label="Which jobs" value={view} onChange={(v) => show({ view: v === "all" ? "" : v })} options={POD_CHOICES} />
            </div>
          )}
          empty={search.trim() ? `No job here matches “${search.trim()}”.` : nothing}
        />
      )}
    </Page>
  );
}
