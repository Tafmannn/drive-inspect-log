/** Every expense on a job, the ones with no receipt first, and where the money goes. */
import { useMemo, useState } from "react";
import { Download, Plus } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { formatGbp } from "@/lib/formatDisplay";
import { exportExpensesCsv, listExpenses, type ExpenseWithJob } from "@/lib/expenseApi";
import { jobHref } from "../decisions";
import { Fact, Facts, Suggestion } from "../JobAdvice";
import { Act, Card, Go } from "../job/parts";
import { plural } from "../planTime";
import { Choice, Failed, Filter, Loading, Page, Pair, PanelLoading, PanelSection, Pick, TableCard, type Column } from "../platform/parts";
import { TONE } from "../platform/paths";
import { useListAddress } from "../platform/useListAddress";
import { useToday } from "../platform/usePlatform";
import { dayText } from "../platform/when";
import { byCategory, bySpendingNeed, countText, findSpending, hasReceipt, inPeriod, jobText, PERIODS, periodWords, SHOW_SPENDING, spendingFacts, spendingHeadline, total, type ShowSpending, type SpendingPeriod } from "./spending";

const expenseHref = (id: string, from: string) => `/expenses/${id}/edit?from=${encodeURIComponent(from)}`;

function WhereItWent({ rows, today }: { rows: ExpenseWithJob[]; today: string }) {
  const [period, setPeriod] = useState<SpendingPeriod>("30d");
  const shown = inPeriod(rows, period, today);
  const parts = byCategory(shown);
  return (
    <Card title="Where the money went" side={<Choice<SpendingPeriod> label="How far back" options={PERIODS} value={period} onChange={(v) => setPeriod(v)} />}>
      {!shown.length ? <p className="text-[13px] text-muted-foreground">Nothing was spent {periodWords(period)}.</p> : (
        <>
          <p className="mb-3 text-[13px] text-muted-foreground"><span className="font-semibold tabular-nums text-foreground">{formatGbp(total(shown))}</span> on {countText(shown.length)} {periodWords(period)}</p>
          <ul className="grid grid-cols-1 gap-x-8 gap-y-2.5 xl:grid-cols-2">
            {parts.map((c) => (
              <li key={c.name} className="text-[13px] leading-[18px]">
                <div className="flex justify-between gap-3"><span className="min-w-0 break-words">{c.name} <span className="text-muted-foreground">{c.count}</span></span><span className="shrink-0 font-semibold tabular-nums">{formatGbp(c.amount)}</span></div>
                <div aria-hidden className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(1, c.share * 100)}%` }} /></div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}

function ExpensePanel({ row, today, from }: { row: ExpenseWithJob; today: string; from: string }) {
  const bare = !hasReceipt(row);
  const edit = expenseHref(row.id, from);
  const photo = row.receipts[0]?.url;
  return (
    <>
      <PanelSection>
        <h3 className="text-[17px] font-semibold leading-6 tracking-[-0.01em]">{formatGbp(Number(row.amount))} for {row.category ? row.category.toLowerCase().replace("ulez/caz", "ULEZ/CAZ") : "something with no category"}</h3>
        <Facts>{spendingFacts(row, today).map((f) => <Fact key={f.text} tone={f.tone}>{f.text}</Fact>)}</Facts>
        {bare ? <Suggestion title="Add the receipt while it can still be found" reason="Without one it's harder to claim the cost or charge it to the client."><Go to={edit} main>Add receipt</Go></Suggestion>
          : <div className="flex flex-wrap gap-2">{photo && <a className="inline-flex h-[34px] items-center rounded-lg border border-foreground/40 bg-card px-3 text-[13px] font-semibold hover:bg-muted" href={photo} target="_blank" rel="noreferrer">See receipt</a>}<Go to={edit}>Edit expense</Go></div>}
      </PanelSection>
      <PanelSection title="What it was for">
        <dl className="space-y-2">
          <Pair label="Job" tone={jobText(row) ? undefined : "muted"}>{jobText(row) ?? "Not linked"}</Pair>
          {row.job_reg && row.job_number && <Pair label="Job number">{row.job_number}</Pair>}
          {row.label && <Pair label="Label">{row.label}</Pair>}
        </dl>
        {row.notes && <p className="break-words text-[13px] leading-[18px] text-muted-foreground">{row.notes}</p>}
        <div className="flex flex-wrap gap-2">{jobText(row) && <Go to={jobHref(row.job_id, from)}>Open job</Go>}{bare && <Go to={edit}>Edit expense</Go>}</div>
      </PanelSection>
    </>
  );
}

export function Finance() {
  const { today } = useToday();
  // Under the phone page's key, so adding or changing an expense refreshes both.
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["control-finance", "desktop"], queryFn: () => listExpenses(), staleTime: 20_000 });
  const { params, search, setSearch, show: showBy, from } = useListAddress();
  const [picked, setPicked] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const show = (SHOW_SPENDING.find(([k]) => k === params.get("receipt"))?.[0] ?? "all") as ShowSpending;
  const rows = useMemo(() => findSpending(data ?? [], show, search).sort(bySpendingNeed), [data, show, search]);
  const current = rows.find((r) => r.id === picked) ?? rows[0];
  const head = data ? spendingHeadline(data, today) : { title: isError ? "Finance" : "Checking expenses", detail: "" };
  const exportAll = async () => {
    setExporting(true);
    try { await exportExpensesCsv(); toast({ title: "Expenses downloaded", description: "The file holds every expense, not just the ones shown.", variant: "success" }); }
    catch { toast({ title: "Expenses weren't downloaded", description: "Try again in a moment.", variant: "destructive" }); }
    finally { setExporting(false); }
  };
  const columns: Column<ExpenseWithJob>[] = [
    { label: "What", cell: (r) => <><span className="block break-words text-sm font-semibold leading-[19px]">{r.category || "No category"}</span>{(r.label || r.supplier || r.notes) && <span className="line-clamp-1 break-words text-xs text-muted-foreground">{r.label || r.supplier || r.notes}</span>}</> },
    { label: "Paid", width: "w-[116px]", cell: (r) => dayText(r.date, today) },
    { label: "Job", width: "w-[24%]", className: "cc-plat__org", cell: (r) => jobText(r) ? <><span className="block break-words">{jobText(r)}</span>{r.job_reg && r.job_number && <span className="block text-xs text-muted-foreground">{r.job_number}</span>}</> : <span className="text-muted-foreground">Not linked</span> },
    { label: "Receipt", width: "w-[112px]", cell: (r) => hasReceipt(r) ? <span className="text-muted-foreground">Attached</span> : <span className={cn("font-semibold", TONE.warning)}>No receipt</span> },
    { label: "Amount", width: "w-[100px]", cell: (r) => <span className="font-semibold tabular-nums">{formatGbp(Number(r.amount))}</span> },
  ];
  return (
    <Page
      title={head.title} detail={head.detail} panelLabel="Selected expense"
      missing={isError && data ? [{ text: "Expenses couldn't be refreshed. This is the last list that loaded.", retry: refetch }] : []}
      tools={<><Act onClick={() => void exportAll()} disabled={exporting || !data?.length}><Download aria-hidden className="h-3.5 w-3.5" />{exporting ? "Downloading" : "Download all"}</Act><Go to={`/expenses/new?from=${encodeURIComponent(from)}`} main><Plus aria-hidden className="h-3.5 w-3.5" />New expense</Go></>}
      panel={(isError && !data) || (data && !data.length) ? null : isLoading ? <PanelLoading /> : current ? <ExpensePanel key={current.id} row={current} today={today} from={from} /> : undefined}
    >
      {isError && !data ? <Failed noun="expenses" retry={refetch} /> : isLoading || !data ? <Loading rows={5} row="h-12" /> : data.length > 0 && (
        <>
          <WhereItWent rows={data} today={today} />
          <TableCard
            title={show === "all" && !search.trim() ? "Expenses" : `${plural(rows.length, "expense")}, ${formatGbp(total(rows))}`} rows={rows} rowId={(r) => r.id} columns={columns}
            name={(r) => `Edit ${r.category || "expense"}, ${formatGbp(Number(r.amount))}`} href={(r) => expenseHref(r.id, from)} selected={current?.id ?? null} onSelect={setPicked}
            side={<div className="flex flex-wrap items-center gap-2"><Filter label="Find an expense" value={search} onChange={setSearch} /><Pick label="Which expenses" value={show} onChange={(v) => showBy({ receipt: v === "all" ? "" : v })} options={[...SHOW_SPENDING]} /></div>}
            empty={search.trim() ? `No expense matches “${search.trim()}”.` : show === "without" ? "Every expense has a receipt." : "No expenses have a receipt yet."}
          />
        </>
      )}
    </Page>
  );
}
