/** What each finished job left after costs, any that lost money or can't be worked out first, and the same added up for each client. */
import { useMemo, useState } from "react";
import { UKPlate } from "@/components/UKPlate";
import { cn } from "@/lib/utils";
import { formatGbp } from "@/lib/formatDisplay";
import { ukToday } from "@/lib/collectionDate";
import { DEFAULT_PROFITABILITY_PERIOD, isProfitabilityPeriod, PROFITABILITY_PERIODS, useProfitabilityData, type ProfitabilityPeriod, type ProfitabilityRow } from "../../hooks/useControlProfitabilityData";
import { jobEditHref, jobHref } from "../decisions";
import { Fact, Facts, Suggestion } from "../JobAdvice";
import { Go } from "../job/parts";
import { plural } from "../planTime";
import { Choice, Failed, Filter, Loading, Page, Pair, PanelLoading, PanelSection, Pick, TableCard, type Column } from "../platform/parts";
import { TONE } from "../platform/paths";
import { useListAddress } from "../platform/useListAddress";
import { useToday } from "../platform/usePlatform";
import { dayText } from "../platform/when";
import { JobHeading } from "../records/JobHeading";
import { byClient, NO_CLIENT, byProfitNeed, findProfit, leftText, lostMoney, profitFacts, profitHeading, profitHeadline, SHOW_PROFIT, type ClientProfit, type ShowProfit } from "./profit";

const PERIODS = PROFITABILITY_PERIODS.map((p) => [p.value, p.value === "all" ? "All time" : p.label.replace("Last ", "").replace(/^./, (c) => c.toUpperCase())] as const);

function ProfitPanel({ row, from }: { row: ProfitabilityRow; from: string }) {
  const charged = row.revenue - row.rechargedRevenue;
  return (
    <>
      <PanelSection><JobHeading from={from} job={{ id: row.jobId, reg: row.vehicleReg, number: row.jobNumber, client: row.clientName }} /></PanelSection>
      <PanelSection>
        <h3 className="text-[17px] font-semibold leading-6 tracking-[-0.01em]">{profitHeading(row)}</h3>
        <Facts>{profitFacts(row).map((f) => <Fact key={f.text} tone={f.tone}>{f.text}</Fact>)}</Facts>
        {row.priceMissing ? <Suggestion title="Add the price" reason="It can't be invoiced or counted here until it has one."><Go to={jobEditHref(row.jobId, from)} main>Set the price</Go></Suggestion>
          : lostMoney(row) ? <Suggestion title="Check the price and the costs" reason="An expense on the wrong job, or one that should have been charged to the client, can cause this."><Go to={jobHref(row.jobId, from)} main>Open job</Go></Suggestion>
          : row.driverCost == null && row.driverId ? <Suggestion title="Check the driver's pay" reason="It needs a rate for each job, or each mile and the distance."><Go to="/control/driver-pay" main>Open Driver Pay</Go></Suggestion> : null}
      </PanelSection>
      <PanelSection title="How it adds up">
        <dl className="space-y-2">
          <Pair label="Price" tone={row.priceMissing ? "warning" : undefined}>{row.priceMissing ? "Not set" : formatGbp(charged)}</Pair>
          {row.rechargedRevenue > 0 && <Pair label="Expenses charged to client">{formatGbp(row.rechargedRevenue)}</Pair>}
          <Pair label="Expenses">{row.loggedExpenses ? formatGbp(row.loggedExpenses) : "None recorded"}</Pair>
          <Pair label="Driver pay" tone={row.driverCost == null ? "warning" : undefined}>{row.driverCost == null ? "Not known" : formatGbp(row.driverCost)}</Pair>
        </dl>
      </PanelSection>
    </>
  );
}

function ClientTable({ rows, onOpen }: { rows: ClientProfit[]; onOpen: (name: string) => void }) {
  const columns: Column<ClientProfit>[] = [
    { label: "Client", cell: (c) => <span className="line-clamp-2 break-words text-sm font-semibold leading-[19px]">{c.name}</span> },
    { label: "Jobs", width: "w-[72px]", cell: (c) => <span className="tabular-nums">{c.jobs}</span> },
    { label: "Charged", width: "w-[17%]", cell: (c) => <span className="tabular-nums">{formatGbp(c.revenue)}</span> },
    { label: "Costs", width: "w-[17%]", cell: (c) => <span className="tabular-nums">{formatGbp(c.cost)}</span> },
    { label: "Left", width: "w-[25%]", cell: (c) => { const note = [c.unpriced && `${plural(c.unpriced, "job")} with no price`, c.unpaid && `${plural(c.unpaid, "job")} without driver pay`].filter(Boolean).join(", "); return <><span className={cn("block font-semibold tabular-nums", c.unpriced === c.jobs ? TONE.warning : c.left < 0 && TONE.danger)}>{c.unpriced === c.jobs ? "Not known" : c.left < 0 ? `Lost ${formatGbp(-c.left)}` : formatGbp(c.left)}</span><span className="block text-xs text-muted-foreground">{note || (c.share == null ? "" : `${Math.round(c.share * 100)}% of what you charged`)}</span></>; } },
  ];
  return <TableCard title="Clients, most left first" rows={rows} rowId={(c) => c.name.toLowerCase()} name={(c) => `See jobs for ${c.name}`} selected={null} onSelect={(key) => { const c = rows.find((x) => x.name.toLowerCase() === key); if (c) onOpen(c.name); }} columns={columns} empty="No jobs finished in this time." />;
}

export function Profitability() {
  const { today } = useToday();
  const { params, search, setSearch, show: showBy, from } = useListAddress();
  const asked = params.get("period");
  const period: ProfitabilityPeriod = isProfitabilityPeriod(asked) ? asked : DEFAULT_PROFITABILITY_PERIOD;
  const { data, isLoading, isError, refetch } = useProfitabilityData(period);
  const [picked, setPicked] = useState<string | null>(null);
  const clients = params.get("by") === "client";
  const show = (SHOW_PROFIT.find(([k]) => k === params.get("show"))?.[0] ?? "all") as ShowProfit;
  const rows = useMemo(() => findProfit(data?.rows ?? [], show, search).sort(byProfitNeed), [data, show, search]);
  const current = rows.find((r) => r.id === picked) ?? rows[0];
  const head = data ? profitHeadline(data.rows, period) : { title: isError ? "Profitability" : "Adding up finished jobs", detail: "" };
  const columns: Column<ProfitabilityRow>[] = [
    { label: "Vehicle", width: "w-[148px]", cell: (r) => <UKPlate reg={r.vehicleReg} size="table" /> },
    { label: "Client", cell: (r) => <><span className={cn("line-clamp-2 break-words", !r.clientName && "text-muted-foreground")}>{r.clientName || "Not set"}</span><span className="block text-xs text-muted-foreground">{dayText(ukToday(new Date(r.completedAt)), today)}</span></> },
    { label: "Driver", width: "w-[18%]", className: "cc-plat__org", cell: (r) => r.driverName || <span className="text-muted-foreground">Not recorded</span> },
    { label: "Charged", width: "w-[96px]", cell: (r) => r.priceMissing ? <span className={TONE.warning}>No price</span> : <span className="tabular-nums">{formatGbp(r.revenue)}</span> },
    { label: "Costs", width: "w-[104px]", className: "cc-plat__setup", cell: (r) => <><span className="block tabular-nums">{formatGbp(r.cost)}</span>{r.costIncomplete && <span className="block text-xs text-muted-foreground">without pay</span>}</> },
    { label: "Left", width: "w-[126px]", cell: (r) => { const t = leftText(r); return <><span className={cn("block font-semibold tabular-nums", t.tone && TONE[t.tone])}>{t.main}</span>{t.sub && <span className="block text-xs text-muted-foreground">{t.sub}</span>}</>; } },
  ];
  const none = { all: "No jobs finished in this time.", lost: "No job lost money, on the costs recorded.", price: "Every finished job has a price.", pay: "Driver pay is known for every finished job." };
  return (
    <Page
      title={head.title} detail={head.detail} panelLabel="Selected job"
      missing={isError && data ? [{ text: "These figures couldn't be refreshed. They are the last ones that loaded.", retry: refetch }] : []}
      tools={<Choice label="How far back" options={PERIODS} value={period} onChange={(v) => showBy({ period: v === DEFAULT_PROFITABILITY_PERIOD ? "" : v })} />}
      panel={clients || (isError && !data) || (data && !data.rows.length) ? null : isLoading ? <PanelLoading /> : current ? <ProfitPanel key={current.id} row={current} from={from} /> : undefined}
    >
      {data && data.rows.length > 0 && <div className="flex"><Choice label="Show by" options={[["job", "By job"], ["client", "By client"]] as const} value={clients ? "client" : "job"} onChange={(v) => showBy({ by: v === "client" ? v : "" })} /></div>}
      {isError && !data ? <Failed noun="profitability" retry={refetch} /> : isLoading || !data ? <Loading rows={5} row="h-12" /> : clients ? <ClientTable rows={byClient(data.rows)} onOpen={(name) => { setSearch(name === NO_CLIENT ? "" : name); showBy({ by: "", show: "" }); }} /> : data.rows.length > 0 && (
        <TableCard
          title="Finished jobs" rows={rows} rowId={(r) => r.id} columns={columns} name={(r) => `Open job for ${r.vehicleReg}`} href={(r) => jobHref(r.jobId, from)} selected={current?.id ?? null} onSelect={setPicked}
          side={<div className="flex flex-wrap items-center gap-2"><Filter label="Find a job" value={search} onChange={setSearch} /><Pick label="Which jobs" value={show} onChange={(v) => showBy({ show: v === "all" ? "" : v })} options={[...SHOW_PROFIT]} /></div>}
          empty={search.trim() ? `No finished job matches “${search.trim()}”.` : none[show]}
        />
      )}
    </Page>
  );
}
