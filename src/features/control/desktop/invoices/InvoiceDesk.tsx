/** Finished work waiting to be invoiced and every invoice, the ones that need a person first. A client opens as a worksheet. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatGbp } from "@/lib/formatDisplay";
import { ConfirmAction } from "@/features/users/components/ConfirmAction";
import { Button } from "@/components/ui/button";
import { useCorrectionReview } from "@/features/invoicing/hooks/useCorrectionReview";
import { useInvoicePrep, type InvoicePrep } from "@/features/invoicing/hooks/useInvoicePrep";
import type { InvoiceRecord } from "@/features/invoicing/hooks/useInvoices";
import { useReadyToBill } from "@/features/invoicing/hooks/useReadyToBill";
import type { ClientBillSummary } from "@/features/invoicing/lib/readyToBill";
import type { InvoiceStatusFilter } from "@/features/invoicing/components/InvoiceList";
import type { Client } from "@/lib/clientApi";
import { clientHref, clientName, invoiceEmail, LINK_JOBS, mainPhone, type ClientRow } from "../clients/clients";
import { Fact, Facts, quiet, Suggestion } from "../JobAdvice";
import { Act, Card, Go, textLink } from "../job/parts";
import { jobHref } from "../decisions";
import { plural } from "../planTime";
import { Failed, Filter, Loading, Note, Page, Pair, PanelLoading, PanelSection, Pick, TableCard, type Column } from "../platform/parts";
import { TONE } from "../platform/paths";
import { useListAddress } from "../platform/useListAddress";
import { useToday, type Missing } from "../platform/usePlatform";
import { dayText } from "../platform/when";
import { amountText, billedTo, byInvoiceNeed, findInvoices, INVOICES, invoicesHeadline, SHOW_INVOICES, statusOf } from "./invoices";
import { InvoicePanel, type PanelClient } from "./InvoicePanel";
import { Worksheet } from "./Worksheet";

type Waiting = ClientBillSummary & { theirs: boolean };
const SHOWN = 60;

function Corrections({ desk }: { desk: InvoicePrep }) {
  const { isSuperAdmin, data, isLoading, isError, refetch, withdraw, reviewing, review, remove } = useCorrectionReview((inv, reason) => desk.actions.cancel(inv, reason));
  if (isLoading) return null;
  if (isError) return <Note retry={refetch}>Corrections waiting for review couldn't be checked.</Note>;
  if (!data?.length) return null;
  return (
    <Card title={`${plural(data.length, "correction")} to review`}>
      <ul className="divide-y">
        {data.map((row) => (
          <li key={row.id} className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0 max-w-[60ch] text-[13px] leading-[18px]">
              <p className="font-semibold">{row.invoice_number}, {row.abort_id ? "abort fee" : "invoice"}</p>
              <p className="break-words text-muted-foreground">{row.reason}</p>
              {row.revised_fee != null && <p>They asked for {formatGbp(Number(row.revised_fee))} instead</p>}
              <p className="text-muted-foreground">Nothing has changed on the invoice yet.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {row.abort_id ? isSuperAdmin && row.job_id && <Go to={jobHref(row.job_id, INVOICES)}>Review on job</Go> : <Act disabled={reviewing !== null} onClick={() => void review(row)}>Review invoice</Act>}
              {(!row.abort_id || isSuperAdmin) && (
                <ConfirmAction title="Withdraw this request?" description={`${row.invoice_number} stays exactly as it is.`} confirm="Withdraw" onConfirm={() => void remove(row.id)}
                  trigger={<Button type="button" variant="outline" size="sm" className={quiet} disabled={withdraw.isPending}>Withdraw</Button>} />
              )}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function WaitingPanel({ row, client, name, open }: { row: Waiting; client?: ClientRow; name: string; open: () => void }) {
  const email = client ? invoiceEmail(client) : null;
  const none = row.unpriced === row.jobs;
  return (
    <>
      <PanelSection>
        <h3 className="break-words text-[17px] font-semibold leading-6 tracking-[-0.01em]">{row.theirs ? `Waiting for ${name} to invoice` : row.value > 0 ? `${formatGbp(row.value)} to invoice ${name}` : `${name} has work with no price`}</h3>
        <Facts>
          <Fact tone="ok">{plural(row.jobs, "job")} finished and not on an invoice</Fact>
          {row.unpriced > 0 && <Fact tone="alert">{row.unpriced === row.jobs ? (row.jobs === 1 ? "It has no price" : "None of them have a price") : `${plural(row.unpriced, "job")} ${row.unpriced === 1 ? "has" : "have"} no price and ${row.unpriced === 1 ? "isn't" : "aren't"} counted`}</Fact>}
          {client && !row.theirs && (email ? <Fact tone="ok">Invoices go to {email}</Fact> : <Fact tone="alert">No email address to send an invoice to</Fact>)}
          {client?.po_required && !row.theirs && <Fact tone="none">They need a PO number on every invoice</Fact>}
          {!client && <Fact tone="alert">This client is archived or couldn't be loaded</Fact>}
        </Facts>
        {client && (
          <Suggestion title={row.theirs ? "Record their invoice when it arrives" : none ? "Set the prices first" : "Prepare one invoice for all of it"} reason={row.theirs ? "Until then the income isn't in your accounts." : "You choose the jobs and expenses before anything is created."}>
            <Act main onClick={open}>{row.theirs ? "Record their invoice" : none ? "See the jobs" : "Prepare invoice"}</Act>
          </Suggestion>
        )}
      </PanelSection>
      {client && (
        <PanelSection title="Contact">
          <dl className="space-y-2">
            <Pair label="Phone" tone={mainPhone(client) ? undefined : "muted"}>{mainPhone(client) ? <a className={textLink} href={`tel:${mainPhone(client)!.replace(/\s/g, "")}`}>{mainPhone(client)}</a> : <span className="font-normal">Not added</span>}</Pair>
            <Pair label="Email" tone={email ? undefined : "muted"}>{email ? <a className={textLink} href={`mailto:${email}`}>{email}</a> : <span className="font-normal">Not added</span>}</Pair>
          </dl>
          <Go to={clientHref(client.id, INVOICES)}>Open client</Go>
        </PanelSection>
      )}
    </>
  );
}

function Overview({ desk, clients, open }: { desk: InvoicePrep; clients: Client[] | undefined; open: (id: string) => void }) {
  const { today } = useToday();
  const { params, search, setSearch, show: showBy } = useListAddress();
  const ready = useReadyToBill();
  const invoices = desk.recentInvoices;
  const { invoicesQuery, clientsQuery } = desk;
  const [picked, setPicked] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const show = (SHOW_INVOICES.find(([k]) => k === params.get("show"))?.[0] ?? "all") as InvoiceStatusFilter;
  const rows = useMemo(() => findInvoices(invoices ?? [], show, search, today).sort(byInvoiceNeed(today)), [invoices, show, search, today]);
  const shown = all ? rows : rows.slice(0, SHOWN);
  const waiting: Waiting[] = useMemo(() => [...(ready.data?.clients ?? []).map((c) => ({ ...c, theirs: false })), ...(ready.data?.selfBilled ?? []).map((c) => ({ ...c, theirs: true }))], [ready.data]);
  const byId = useMemo(() => new Map((clients ?? []).map((c) => [c.id, c as ClientRow])), [clients]);
  const nameOf = (id: string) => { const c = byId.get(id); return c ? clientName(c) : clients ? "An archived client" : "Client"; };
  const inv = rows.find((r) => `i:${r.id}` === picked);
  const wait = waiting.find((w) => `c:${w.clientId}` === picked) ?? (inv ? undefined : waiting[0]);
  const shownInv = inv ?? (wait ? undefined : rows[0]);
  const contact = (i: InvoiceRecord): PanelClient | undefined => { const c = i.client_id ? byId.get(i.client_id) : undefined; return c && { phone: mainPhone(c), email: invoiceEmail(c) }; };
  const loading = ready.isLoading || desk.invoicesLoading;
  const head = loading ? { title: "Checking invoices", detail: "" } : invoicesHeadline(ready.data ?? null, invoices ?? null, today);
  const missing = [
    ready.isError && { text: ready.data ? "Finished work couldn't be refreshed. This is the last check that loaded." : "Finished work waiting to be invoiced couldn't be checked.", retry: ready.refetch },
    invoicesQuery.isError && invoices && { text: "Invoices couldn't be refreshed. This is the last list that loaded.", retry: invoicesQuery.refetch },
    clientsQuery.isError && !clients && { text: "Clients couldn't be loaded, so names and contact details are missing.", retry: clientsQuery.refetch },
    desk.settingsQuery.isError && { text: "Your invoice settings couldn't be loaded, so invoices can't be created or sent.", retry: desk.settingsQuery.refetch },
  ].flatMap((m) => (m ? [m as Missing] : []));
  const waitColumns: Column<Waiting>[] = [
    { label: "Client", cell: (w) => <span className="line-clamp-2 break-words text-sm font-semibold leading-[19px]">{nameOf(w.clientId)}</span> },
    { label: "Finished jobs", width: "w-[112px]", cell: (w) => <span className="tabular-nums">{w.jobs}</span> },
    { label: "Next step", width: "w-[30%]", cell: (w) => w.unpriced ? <span className={cn("font-semibold", TONE.warning)}>{w.unpriced === w.jobs ? "Needs a price" : `${w.unpriced} ${w.unpriced === 1 ? "needs" : "need"} a price`}</span> : w.theirs ? <span className="text-muted-foreground">They send you the invoice</span> : <span>Ready to invoice</span> },
    { label: "Value", width: "w-[116px]", cell: (w) => <span className="font-semibold tabular-nums">{w.value > 0 ? formatGbp(w.value) : "Not known"}</span> },
  ];
  const columns: Column<InvoiceRecord>[] = [
    { label: "Invoice", width: "w-[26%]", cell: (i) => <><span className="block break-words text-sm font-semibold leading-[19px]">{i.invoice_number}</span>{i.client_ref && <span className="line-clamp-1 break-all text-xs text-muted-foreground">{i.client_ref}</span>}</> },
    { label: "Client", cell: (i) => <span className="line-clamp-2 break-words">{billedTo(i)}</span> },
    { label: "Issued", width: "w-[104px]", className: "cc-plat__org", cell: (i) => (i.issue_date ? dayText(i.issue_date, today) : "Not recorded") },
    { label: "Status", width: "w-[126px]", cell: (i) => { const s = statusOf(i, today); return <span className={cn(s.tone && TONE[s.tone], (s.tone === "danger" || s.tone === "warning") && "font-semibold")}>{s.text}</span>; } },
    { label: "Total", width: "w-[108px]", cell: (i) => <span className="font-semibold tabular-nums">{amountText(i)}</span> },
  ];
  const others = (clients ?? []).map((c) => [c.id, clientName(c as ClientRow)] as const).sort((a, b) => a[1].localeCompare(b[1]));
  const nothing = !loading && !waiting.length && !invoices?.length;
  return (
    <Page title={head.title} detail={head.detail} missing={missing} panelLabel="Selected invoice or client"
      tools={<>{others.length > 0 && <Pick label="Prepare an invoice for" value="" onChange={(id) => id && open(id)} options={[["", "Choose a client"], ...others]} />}<Go to={`/invoice/new?from=${encodeURIComponent(INVOICES)}`}><Plus aria-hidden className="h-3.5 w-3.5" />Blank invoice</Go></>}
      panel={loading ? <PanelLoading /> : wait ? <WaitingPanel key={wait.clientId} row={wait} client={byId.get(wait.clientId)} name={nameOf(wait.clientId)} open={() => open(wait.clientId)} />
        : shownInv ? <InvoicePanel key={shownInv.id} inv={shownInv} desk={desk} today={today} client={contact(shownInv)} /> : nothing ? null : undefined}>
      {loading ? <Loading rows={6} row="h-12" /> : (
        <>
          <Corrections desk={desk} />
          {waiting.length > 0 && (
            <TableCard title="Finished work to invoice" rows={waiting} rowId={(w) => `c:${w.clientId}`} columns={waitColumns} name={(w) => `${nameOf(w.clientId)}, ${plural(w.jobs, "job")} to invoice`}
              selected={wait ? `c:${wait.clientId}` : null} onSelect={setPicked} />
          )}
          {!!ready.data?.unlinked && <Note>{plural(ready.data.unlinked, "finished job")} {ready.data.unlinked === 1 ? "has" : "have"} no client, so {ready.data.unlinked === 1 ? "it" : "they"} can't be invoiced. <Link className={textLink} to={LINK_JOBS}>Link {ready.data.unlinked === 1 ? "it" : "them"} to a client</Link></Note>}
          {!invoices ? <Failed noun="invoices" retry={invoicesQuery.refetch} /> : (
            <TableCard title={show === "all" && !search.trim() ? "Invoices" : plural(rows.length, "invoice")} rows={shown} rowId={(i) => `i:${i.id}`} columns={columns} name={(i) => `${i.invoice_number}, ${billedTo(i)}, ${amountText(i)}`}
              selected={shownInv ? `i:${shownInv.id}` : null} onSelect={setPicked}
              side={invoices.length > 0 && <div className="flex flex-wrap items-center gap-2"><Filter label="Find an invoice" value={search} onChange={setSearch} /><Pick label="Which invoices" value={show} onChange={(v) => showBy({ show: v === "all" ? "" : v })} options={[...SHOW_INVOICES]} /></div>}
              empty={!invoices.length ? "No invoices yet. The first one you create will show here." : search.trim() ? `No invoice matches “${search.trim()}”.` : "No invoices like that."}
              foot={rows.length > shown.length ? <button type="button" className={textLink} onClick={() => setAll(true)}>Show all {rows.length}</button> : invoices.length >= 200 ? <span className="text-muted-foreground">These are the 200 newest invoices.</span> : undefined} />
          )}
        </>
      )}
    </Page>
  );
}

export function InvoiceDesk() {
  const { params, put } = useListAddress();
  const wanted = params.get("clientId");
  // A client opened here is a step forward, so Back returns to the list as it was.
  const desk = useInvoicePrep({ onClientChange: (id) => { if ((id ?? "") !== (wanted ?? "")) put({ clientId: id ?? "", abortCorrectionJob: "", show: "", search: "" }, true); } });
  const { selectedClientId, handleClientChange, clientsQuery } = desk;
  // Back and Forward change the address without a click here. The worksheet follows, starting clean.
  const seen = useRef(wanted);
  useEffect(() => {
    if (seen.current === wanted) return;
    seen.current = wanted;
    if (wanted !== selectedClientId) handleClientChange(wanted);
  }, [wanted, selectedClientId, handleClientChange]);
  const clients = clientsQuery.data;
  const unknown = !!wanted && !!clients && !clients.some((c) => c.id === wanted);
  if (!wanted) return <><Overview desk={desk} clients={clients} open={handleClientChange} />{desk.dialogs}</>;
  if (unknown || (clientsQuery.isError && !clients)) {
    return (
      <Page title={unknown ? "This client can't be invoiced." : "Prepare an invoice"} detail={unknown ? "They may have been archived. Restore them on the Clients page first." : ""} tools={<Go to={INVOICES}><ArrowLeft aria-hidden className="h-3.5 w-3.5" />All invoices</Go>}>
        {!unknown && <Failed noun="this client" retry={clientsQuery.refetch} />}
      </Page>
    );
  }
  return (
    <>
      {desk.selectedClient?.id === wanted ? <Worksheet key={wanted} desk={desk} client={desk.selectedClient} /> : <Page title="Prepare an invoice" panelLabel="This invoice" panel={<PanelLoading />}><Loading rows={5} row="h-12" /></Page>}
      {desk.dialogs}
    </>
  );
}
