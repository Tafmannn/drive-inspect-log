/** Every driver, whoever needs something first, with the selected one at the side. */
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { UserAvatar } from "@/components/UserAvatar";
import { CreateUserModal } from "@/features/users/components/CreateUserModal";
import { useAddressSearch } from "@/hooks/useAddressSearch";
import type { DriverPerformance } from "@/lib/driverPerformance";
import { cn } from "@/lib/utils";
import { resolveDriverFilter } from "../../hooks/useControlDriversData";
import { driverHref, driverSetUpHref } from "../admin/paths";
import { PersonAdvice } from "../admin/PersonAdvice";
import { Fact, Facts, Suggestion } from "../JobAdvice";
import { Act, Go, textLink } from "../job/parts";
import { plural } from "../planTime";
import { Failed, Filter, Loading, Page, Pair, PanelLoading, PanelSection, Pick, TableCard, type Column } from "../platform/parts";
import { TONE } from "../platform/paths";
import { driversHeadline, findDrivers, headingOf, jobsHref, recentFacts, SHOW_DRIVERS, type DriverLine, type ShowDrivers } from "./drivers";
import { useDrivers } from "./useDrivers";

const DRIVERS = "/control/drivers";

export function DriverAdvice({ line }: { line: DriverLine }) {
  const navigate = useNavigate();
  // The only edit it suggests is the licence date.
  if (line.person.needs.length) return <PersonAdvice line={line.person} onEdit={() => navigate(`${driverSetUpHref(line.id)}#licence`)} resend />;
  if (line.work.tone === "stuck") {
    return <Suggestion title="Ask them how it is going" reason="The job is still open, but nothing has been recorded on it for 24 hours."><Go to={jobsHref(line.name)} main>See their jobs</Go></Suggestion>;
  }
  return null;
}

/** The facts under the heading: what they need, their open jobs, then their details. */
export function DriverFacts({ line }: { line: DriverLine }) {
  const { work, person } = line;
  const stuck = work.tone === "stuck";
  const listed = person.needs.length > 0 && stuck;
  return (
    <Facts>
      {listed && <Fact tone="alert">One of their jobs has had no update for a day</Fact>}
      <Fact tone={work.tone === "none" ? "none" : "ok"}>{work.text}{work.detail ? `. The latest is ${work.detail}` : ""}</Fact>
      {person.facts.map((f) => <Fact key={f.text} tone={f.tone}>{f.text}</Fact>)}
    </Facts>
  );
}

export function RecentSection({ perf, failed, loading }: { perf: DriverPerformance | undefined; failed: boolean; loading: boolean }) {
  return (
    <PanelSection title="Last 60 days">
      {failed ? <p className="text-[13px] leading-[18px] text-muted-foreground">Their recent jobs couldn't be checked.</p>
        : loading ? <p className="text-[13px] leading-[18px] text-muted-foreground">Checking their recent jobs</p>
        : <Facts>{recentFacts(perf).map((f) => <Fact key={f.text} tone={f.tone}>{f.text}</Fact>)}</Facts>}
    </PanelSection>
  );
}

export function ContactSection({ line }: { line: DriverLine }) {
  const phone = line.row?.phone?.trim() || line.person.phone;
  return (
    <PanelSection title="Contact">
      <dl className="space-y-2">
        <Pair label="Phone" tone={phone ? undefined : "muted"}>{phone ? <a className={textLink} href={`tel:${phone.replace(/\s/g, "")}`}>{phone}</a> : <span className="font-normal">Not added</span>}</Pair>
        {line.person.email && <Pair label="Email"><a className={textLink} href={`mailto:${line.person.email}`}>{line.person.email}</a></Pair>}
      </dl>
    </PanelSection>
  );
}

function DriverPanel({ line, recent, from }: { line: DriverLine; recent: ReturnType<typeof useDrivers>["recent"]; from: string }) {
  const set = !!line.row;
  return (
    <>
      <PanelSection>
        <div className="mb-3 flex items-center gap-3">
          <UserAvatar photoPath={line.person.photoPath} name={line.name} className="h-11 w-11 shrink-0 ring-1 ring-border" />
          <div className="min-w-0">
            <p className="break-words text-[15px] font-semibold leading-5">{line.name}</p>
            <p className="text-xs text-muted-foreground">{line.employment}{line.row?.trade_plate_number ? `, trade plate ${line.row.trade_plate_number}` : ""}</p>
          </div>
        </div>
        <h3 className="text-[15px] font-semibold leading-5">{headingOf(line)}</h3>
        <DriverFacts line={line} />
        <DriverAdvice line={line} />
        <div className="flex flex-wrap gap-2">
          {set && <Go to={driverHref(line.id, from)} main={!line.need}>Open driver</Go>}
          {set && line.work.tone !== "stuck" && <Go to={jobsHref(line.name)}>See their jobs</Go>}
        </div>
      </PanelSection>
      {line.row && <RecentSection perf={recent.data?.[line.row.id]} failed={recent.isError} loading={recent.isLoading} />}
      <ContactSection line={line} />
    </>
  );
}

function resolveShow(value: string | null): ShowDrivers {
  if (value === "needs") return "needs";
  const old = resolveDriverFilter(value);
  return old === "active" ? "all" : old;
}

export function DriverList() {
  const { lines, loading, failed, retry, missing, checked, recent } = useDrivers();
  const [params, setParams] = useSearchParams();
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const show = resolveShow(params.get("filter"));
  const put = (changed: Record<string, string>) => setParams((now) => {
    const next = new URLSearchParams(now);
    for (const [key, value] of Object.entries(changed)) if (value) next.set(key, value); else next.delete(key);
    return next;
  }, { replace: true });
  const { search, setSearch, typed } = useAddressSearch(params.get("search") ?? "", (term) => put({ search: term.trim() }));

  const ready = !loading && !!lines;
  const shown = findDrivers(lines ?? [], show, search);
  const current = shown.find((l) => l.id === picked) ?? shown[0];
  const head = ready ? driversHeadline(lines, checked) : { title: failed ? "Drivers" : "Checking every driver", detail: "" };
  const query = params.toString();
  const from = query ? `${DRIVERS}?${query}` : DRIVERS;

  const columns: Column<DriverLine>[] = [
    { label: "Driver", width: "w-[33%]", cell: (l) => (
      <span className="flex items-center gap-3">
        <UserAvatar photoPath={l.person.photoPath} name={l.name} className="h-9 w-9 shrink-0 ring-1 ring-border" />
        <span className="min-w-0"><span className="line-clamp-2 break-words text-sm font-semibold leading-[19px]">{l.name}</span><span className="block text-xs text-muted-foreground">{l.gone ? (l.person.access === "archived" ? "Archived" : "Inactive") : l.employment}</span></span>
      </span>
    ) },
    { label: "What they need", cell: (l) => l.need ? (
      <>
        <span className={cn("block font-semibold", TONE[l.need.tone])}>{l.need.text}</span>
        {l.more > 0 && <span className="block text-xs text-muted-foreground">and {plural(l.more, "more thing")}</span>}
      </>
    ) : <span className="text-muted-foreground">{l.person.checked ? "Nothing" : "Not fully checked"}</span> },
    { label: "Working on", width: "w-[25%]", cell: (l) => (
      <>
        <span className={cn("block", l.work.tone === "none" && "text-muted-foreground")}>{l.work.text}</span>
        {l.work.detail && <span className="block break-words text-xs text-muted-foreground">{l.work.detail}</span>}
      </>
    ) },
    { label: "Trade plate", width: "w-[110px]", className: "cc-plat__setup", cell: (l) => l.row?.trade_plate_number ? <span className="break-words">{l.row.trade_plate_number}</span> : <span className="text-muted-foreground">None</span> },
  ];
  const nobody: Record<ShowDrivers, string> = {
    all: "No drivers yet.", needs: checked ? "No driver needs anything right now." : "Nothing found, but some checks didn't load.", "with-workload": "No driver has an open job.", "no-workload": "Every driver has an open job.",
    "licence-expiring": "No licence has ended or ends in the next 30 days.", "missing-plate": "Every driver has a trade plate saved.", inactive: "No drivers are inactive or archived.",
  };
  return (
    <Page
      title={head.title} detail={head.detail} panelLabel="Selected driver" missing={missing}
      tools={<Act main onClick={() => setAdding(true)}><Plus aria-hidden className="h-3.5 w-3.5" />New driver</Act>}
      panel={failed ? null : !ready ? <PanelLoading /> : current ? <DriverPanel key={current.id} line={current} recent={recent} from={from} /> : undefined}
    >
      {failed ? <Failed noun="drivers" retry={retry} /> : !ready ? <Loading rows={5} row="h-12" /> : (
        <TableCard
          title="Drivers" rows={shown} rowId={(l) => l.id} name={(l) => `Open ${l.name}`} columns={columns}
          href={(l) => (l.row ? driverHref(l.id, from) : driverSetUpHref(l.id))}
          side={(
            <div className="flex flex-wrap items-center gap-2">
              <Filter label="Find a driver" value={search} onChange={setSearch} />
              <Pick label="Which drivers" value={show} onChange={(v) => put({ filter: v === "all" ? "" : v, search: typed().trim() })} options={[...SHOW_DRIVERS]} />
            </div>
          )}
          selected={current?.id ?? null} onSelect={setPicked}
          empty={search.trim() ? `No driver matches “${search.trim()}”.` : nobody[show]}
        />
      )}
      <CreateUserModal open={adding} onOpenChange={setAdding} />
    </Page>
  );
}
