/** One client's invoice being put together: jobs, then expenses, with the running total at the side. */
import { Link } from "react-router-dom";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { cn } from "@/lib/utils";
import { formatGbp } from "@/lib/formatDisplay";
import { ConfirmAction } from "@/features/users/components/ConfirmAction";
import type { InvoicePrep } from "@/features/invoicing/hooks/useInvoicePrep";
import type { EligibleJob } from "@/features/invoicing/hooks/useInvoicePrepData";
import { chargeForExpense, jobRef, paymentTermsLabel, type BillableExpense } from "@/features/invoicing/lib/invoiceMath";
import type { Client } from "@/lib/clientApi";
import { clientEditHref, clientHref, clientName, invoiceAddress, invoiceEmail, mainPhone, termsText, type ClientRow } from "../clients/clients";
import { jobEditHref, jobHref } from "../decisions";
import { Fact, Facts, quiet, Suggestion } from "../JobAdvice";
import { Field } from "../admin/fields";
import { Act, Card, Go, textLink } from "../job/parts";
import { plural } from "../planTime";
import { Failed, Loading, Note, Page, Pair, PanelSection } from "../platform/parts";
import { TONE } from "../platform/paths";
import { useToday } from "../platform/usePlatform";
import { dayText } from "../platform/when";
import { billPrice, canOverride, finishedOn, holdUp, INVOICES, invoiceClientHref, routeOf } from "./invoices";
import { InvoicePanel } from "./InvoicePanel";
import { SelfBill } from "./SelfBill";

const pad = (n: number) => String(n).padStart(2, "0");
const toIso = (d?: Date) => (d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : "");
const toDate = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00`) : undefined);
const box = "h-4 w-4 shrink-0 accent-primary disabled:opacity-40";

function Dates({ desk }: { desk: InvoicePrep }) {
  const cls = "h-[30px] w-[142px] rounded-md border-input bg-card px-2 py-0 text-[13px] md:text-[13px]";
  return (
    <div className="flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
      <label className="flex items-center gap-1.5">Finished from<DateInput aria-label="Finished from" value={toIso(desk.dateFrom)} onChange={(e) => desk.setDateFrom(toDate(e.target.value))} className={cls} /></label>
      <label className="flex items-center gap-1.5">to<DateInput aria-label="Finished to" value={toIso(desk.dateTo)} onChange={(e) => desk.setDateTo(toDate(e.target.value))} className={cls} /></label>
      {(desk.dateFrom || desk.dateTo) && <button type="button" className={textLink} onClick={() => { desk.setDateFrom(undefined); desk.setDateTo(undefined); }}>Any date</button>}
    </div>
  );
}

function JobRow({ job, desk, today, from }: { job: EligibleJob; desk: InvoicePrep; today: string; from: string }) {
  const open = desk.isJobSelectable(job);
  const ticked = desk.selectedJobIds.has(job.id);
  const price = billPrice(job);
  const why = desk.selfBilled && !job.readiness?.alreadyInvoiced ? null : holdUp(job);
  const forced = desk.isOverridden(job.id) && !!why && !job.readiness?.alreadyInvoiced;
  const drop = () => { desk.invoiceOverrides.unacknowledge(job.id); desk.setSelectedJobIds((now) => { const next = new Set(now); next.delete(job.id); return next; }); };
  const done = finishedOn(job);
  return (
    <tr className={cn("border-t", ticked ? "bg-primary-soft dark:bg-primary/10" : open && "hover:bg-muted/50")}>
      <td className="py-2.5 pl-4 pr-1 align-top"><input type="checkbox" className={cn(box, "mt-0.5")} checked={ticked} disabled={!open} onChange={() => desk.toggleJob(job.id)} aria-label={`Put ${job.vehicle_reg}, ${jobRef(job)} on the invoice`} /></td>
      <td className="px-3 py-2.5 align-top">
        <Link to={jobHref(job.id, from)} className="text-sm font-semibold leading-[19px] hover:underline">{job.vehicle_reg}</Link> <span className="break-all text-xs text-muted-foreground">{jobRef(job)}</span>
        <span className="block break-words text-xs text-muted-foreground">{routeOf(job)}</span>
      </td>
      <td className="cc-plat__org px-3 py-2.5 align-top">{done ? dayText(done, today) : "Not recorded"}</td>
      <td className="px-3 py-2.5 align-top">
        {!why ? <span className={desk.selfBilled ? "text-muted-foreground" : TONE.success}>{desk.selfBilled ? "Waiting for their invoice" : job.status === "aborted" ? "Ready, abort fee" : "Ready"}</span>
          : <span className={cn(job.readiness?.alreadyInvoiced ? "text-muted-foreground" : cn("font-semibold", TONE.warning))}>{why}</span>}
        {why === "No price" && <Link className={cn(textLink, "block")} to={jobEditHref(job.id, from)}>Set the price</Link>}
        {forced ? <button type="button" className={cn(textLink, "block")} onClick={drop} aria-label={`Leave ${job.vehicle_reg} off after all`}>Allowed by you. Undo</button>
          : !desk.selfBilled && canOverride(job) && (
            <ConfirmAction title={`Invoice ${job.vehicle_reg} anyway?`} description={`${why}. The client may question the charge. This only applies until you sign out.`} confirm="Allow it" onConfirm={() => desk.invoiceOverrides.acknowledge(job.id)}
              trigger={<button type="button" className={cn(textLink, "block text-left")} aria-label={`Invoice ${job.vehicle_reg} anyway`}>Invoice it anyway</button>} />
          )}
      </td>
      <td className="py-2.5 pl-3 pr-4 text-right align-top font-semibold tabular-nums">{price != null ? formatGbp(price) : <span className={cn(TONE.warning)}>Not known</span>}</td>
    </tr>
  );
}

function Jobs({ desk, from }: { desk: InvoicePrep; from: string }) {
  const { today } = useToday();
  const { visibleJobs, selectableJobs, selectedJobIds, invoicedCount } = desk;
  const allOn = selectableJobs.length > 0 && selectedJobIds.size === selectableJobs.length;
  return (
    <section aria-label="Jobs" className="overflow-hidden rounded-[14px] border bg-card [box-shadow:var(--shadow-card)]">
      <header className="flex min-h-[46px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 pb-2.5 pt-3">
        <h2 className="text-[15px] font-semibold leading-[22px] tracking-[-0.01em]">{desk.selfBilled ? "Tick the jobs on their invoice" : "Tick the jobs to invoice"}</h2>
        <Dates desk={desk} />
      </header>
      {desk.eligibleError ? <div className="border-t"><Failed noun="this client's jobs" retry={desk.jobsQuery.refetch} /></div>
        : desk.isLoading ? <div className="border-t p-4"><Loading rows={3} /></div>
        : !visibleJobs.length ? <p className="border-t px-4 py-7 text-center text-[13px] text-muted-foreground">{desk.dateFrom || desk.dateTo ? "No finished jobs between those dates." : invoicedCount ? "Everything for this client is already invoiced." : "This client has no finished jobs to invoice."}</p>
        : (
          <table className="w-full table-fixed text-[13px] leading-[18px]">
            <colgroup><col className="w-[34px]" /><col /><col className="cc-plat__org w-[110px]" /><col className="w-[26%]" /><col className="w-[104px]" /></colgroup>
            <thead><tr className="text-left text-xs text-muted-foreground">
              <th scope="col" className="pb-2 pl-4 pr-1"><input type="checkbox" className={cn(box, "block")} checked={allOn} disabled={!selectableJobs.length} onChange={desk.toggleAll} aria-label="Every job that's ready" /></th>
              <th scope="col" className="px-3 pb-2 font-medium">Job</th><th scope="col" className="cc-plat__org px-3 pb-2 font-medium">Finished</th><th scope="col" className="px-3 pb-2 font-medium">Can it be billed?</th><th scope="col" className="pb-2 pl-3 pr-4 text-right font-medium">Price</th>
            </tr></thead>
            <tbody>{visibleJobs.map((j) => <JobRow key={j.id} job={j} desk={desk} today={today} from={from} />)}</tbody>
          </table>
        )}
      {invoicedCount > 0 && !desk.eligibleError && <div className="border-t px-4 py-2.5 text-[13px]"><button type="button" aria-pressed={desk.showInvoiced} className={textLink} onClick={() => desk.setShowInvoiced((v) => !v)}>{desk.showInvoiced ? "Hide" : "Show"} {plural(invoicedCount, "job")} already invoiced</button></div>}
    </section>
  );
}

function Expenses({ desk }: { desk: InvoicePrep }) {
  const { expenses, selectedExpenseIds, setExpensesSelected, selectedJobs, vatRegistered } = desk;
  const { today } = useToday();
  if (desk.expensesQuery.isError) return <Failed noun="expenses for these jobs" retry={desk.expensesQuery.refetch} />;
  if (desk.expensesLoading) return <Loading rows={3} />;
  if (!expenses.length) return <Card title="Expenses to charge"><p className="text-[13px] text-muted-foreground">These jobs have no expenses left to charge for.</p></Card>;
  const chosen = expenses.filter((e) => selectedExpenseIds.has(e.id));
  const bare = chosen.filter((e) => !e.receipts.length).length;
  const noVat = vatRegistered ? chosen.filter((e) => e.vat_amount == null).length : 0;
  const kinds = [...new Set(expenses.map((e) => e.category))].sort((a, b) => a.localeCompare(b)).map((k) => { const all = expenses.filter((e) => e.category === k); return { k, all, on: all.filter((e) => selectedExpenseIds.has(e.id)).length }; });
  const line = (e: BillableExpense) => (
    <li key={e.id}>
      <label className="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 text-[13px] leading-[18px] hover:bg-muted/50">
        <input type="checkbox" className={cn(box, "mt-px")} checked={selectedExpenseIds.has(e.id)} onChange={(ev) => setExpensesSelected([e.id], ev.target.checked)} />
        <span className="min-w-0 flex-1 break-words"><span className="font-semibold">{e.category}</span> <span className="text-muted-foreground">{[e.supplier || e.label, dayText(e.date, today)].filter(Boolean).join(", ")}</span></span>
        {!e.receipts.length && <span className={cn("shrink-0 font-semibold", TONE.warning)}>No receipt</span>}
        <span className="w-[76px] shrink-0 text-right font-semibold tabular-nums">{formatGbp(chargeForExpense(e, vatRegistered).charged)}</span>
      </label>
    </li>
  );
  return (
    <Card title="Expenses to charge" side={<span className="text-[13px] text-muted-foreground">{chosen.length} of {expenses.length} ticked, <span className="font-semibold tabular-nums text-foreground">{formatGbp(desk.draft.expensesTotal)}</span></span>}>
      <div className="space-y-3">
        {desk.fuelNote && <p className="text-[13px] leading-[18px] text-muted-foreground">{desk.fuelNote.replace(/\s+—\s+/g, ", ")}</p>}
        {kinds.length > 1 && (
          <div role="group" aria-label="Tick a whole kind of expense" className="flex flex-wrap gap-1.5">
            {kinds.map(({ k, all, on }) => <button key={k} type="button" aria-pressed={on === all.length} onClick={() => setExpensesSelected(all.map((e) => e.id), on !== all.length)}
              className={cn("rounded-md border px-2.5 py-1 text-[13px] leading-[18px]", on === all.length ? "border-primary bg-primary-soft font-semibold text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>{k} {on} of {all.length}</button>)}
          </div>
        )}
        {selectedJobs.filter((j) => expenses.some((e) => e.job_id === j.id)).map((j) => (
          <div key={j.id}><h3 className="px-2 text-[13px] font-semibold leading-[18px]">{j.vehicle_reg} <span className="font-normal text-muted-foreground">{jobRef(j)}</span></h3><ul className="mt-0.5">{expenses.filter((e) => e.job_id === j.id).map(line)}</ul></div>
        ))}
        {bare > 0 && <Note>{plural(bare, "ticked expense")} {bare === 1 ? "has" : "have"} no receipt, and the invoice will show a gap where {bare === 1 ? "it" : "each"} should be. Add {bare === 1 ? "it" : "them"} or untick {bare === 1 ? "it" : "them"} first.</Note>}
        {noVat > 0 && <Note>{plural(noVat, "ticked expense")} {noVat === 1 ? "has" : "have"} no VAT recorded, so {noVat === 1 ? "it's" : "they're"} charged at the full amount paid with VAT added on top.</Note>}
      </div>
    </Card>
  );
}

function Summary({ desk, client, from }: { desk: InvoicePrep; client: ClientRow; from: string }) {
  const { draft, selectedJobs, unpricedSelected, vatRegistered, expensesQuery } = desk;
  const name = clientName(client);
  const email = invoiceEmail(client);
  const address = invoiceAddress(client);
  const terms = client.payment_terms ? termsText(client.payment_terms) ?? paymentTermsLabel(client.payment_terms) : null;
  const n = selectedJobs.length;
  const forced = selectedJobs.filter((j) => !j.readiness?.ready).length;
  // An invoice must not leave out expenses only because they couldn't be read.
  const stop = desk.createDisabled || desk.poMissing || expensesQuery.isError || (n > 0 && !expensesQuery.data);
  const busy = desk.createInvoice.isPending;
  if (desk.selfBilled) {
    const known = selectedJobs.reduce((s, j) => s + (billPrice(j) ?? 0), 0);
    return (
      <PanelSection>
        <h3 className="text-[17px] font-semibold leading-6 tracking-[-0.01em]">{name} invoice you</h3>
        <Facts><Fact tone="none">They raise the invoice themselves, so you don't send one</Fact><Fact tone="none">When it arrives, tick its jobs and record it here. The income then shows in your accounts</Fact>{n > 0 && <Fact tone="ok">{plural(n, "job")} ticked, {formatGbp(known)} at your prices</Fact>}</Facts>
        <Go to={clientHref(client.id, from)}>Open client</Go>
      </PanelSection>
    );
  }
  return (
    <>
      <PanelSection>
        <h3 className="text-[17px] font-semibold leading-6 tracking-[-0.01em]">{n ? `${formatGbp(draft.total)} for ${plural(n, "job")}` : "No jobs ticked yet"}</h3>
        {n > 0 && (
          <dl className="space-y-2">
            <Pair label="Jobs" short>{formatGbp(draft.transportTotal)}</Pair>
            <Pair label="Expenses" short tone={expensesQuery.isError ? "warning" : undefined}>{expensesQuery.isError ? "Not known" : desk.expensesLoading ? "Checking" : formatGbp(draft.expensesTotal)}</Pair>
            {vatRegistered && <Pair label={`VAT at ${desk.vatRate}%`} short>{formatGbp(draft.vatAmount)}</Pair>}
            <div className="border-t pt-2"><Pair label="Total to pay" short>{formatGbp(draft.total)}</Pair></div>
          </dl>
        )}
        <Facts>
          {unpricedSelected.length > 0 && <Fact tone="alert">{unpricedSelected.map((j) => j.vehicle_reg).join(", ")} {unpricedSelected.length === 1 ? "has" : "have"} no price. Set it or untick {unpricedSelected.length === 1 ? "it" : "them"}</Fact>}
          {forced > 0 && <Fact tone="alert">{plural(forced, "job")} {forced === 1 ? "isn't" : "aren't"} ready, but you allowed {forced === 1 ? "it" : "them"}</Fact>}
          {!desk.settings && !desk.settingsLoading ? <Fact tone="alert">Your VAT setting couldn't be read, so nothing can be created</Fact> : desk.settings && !vatRegistered && <Fact tone="none">No VAT is added, because the business isn't VAT registered</Fact>}
          {email ? <Fact tone="ok">Goes to {email}</Fact> : <Fact tone="alert">No email address for invoices. <Link className={textLink} to={clientEditHref(client.id, "invoicing")}>Add one</Link></Fact>}
          {!address && <Fact tone="alert">No address to put on the invoice. <Link className={textLink} to={clientEditHref(client.id, "invoicing")}>Add one</Link></Fact>}
          {terms ? <Fact tone="ok">Payment terms: {terms.toLowerCase()}</Fact> : <Fact tone="none">No payment terms, so the invoice won't have a due date</Fact>}
        </Facts>
        {!n && desk.selectableJobs.length > 0 && <Suggestion title={desk.selectableJobs.length === 1 ? "Start with the job that's ready" : `Start with all ${desk.selectableJobs.length} that are ready`} reason="You can untick any of them."><Act main onClick={desk.toggleAll}>{desk.selectableJobs.length === 1 ? "Tick it" : "Tick them all"}</Act></Suggestion>}
      </PanelSection>
      {n > 0 && (
        <PanelSection>
          <Field label="Their PO or reference" value={desk.clientRef} onChange={(v) => desk.setClientRef(v.slice(0, 60))} required={!!client.po_required} />
          {desk.poMissing && <p className="text-[13px] text-warning">{name} need one on every invoice.</p>}
          <div className="flex flex-wrap gap-2">
            <Act main disabled={stop} onClick={() => void desk.handleCreateInvoice({ thenEmail: true })}>{busy && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}{busy ? "Creating" : "Create and email"}</Act>
            <Act disabled={stop} onClick={() => void desk.handleCreateInvoice()}>Create draft</Act>
            <Button type="button" variant="outline" size="sm" className={quiet} disabled={desk.isPreviewing || desk.expensesLoading || expensesQuery.isError} onClick={() => void desk.handlePreviewPdf()}>{desk.isPreviewing ? "Opening preview" : "Preview PDF"}</Button>
          </div>
          <p className="text-xs text-muted-foreground">You confirm the address before anything is sent.</p>
        </PanelSection>
      )}
    </>
  );
}

export function Worksheet({ desk, client }: { desk: InvoicePrep; client: Client }) {
  const { today } = useToday();
  const row = client as ClientRow;
  const from = invoiceClientHref(client.id);
  const name = clientName(row);
  const ready = desk.billableJobs.filter((j) => j.readiness?.ready);
  const held = desk.billableJobs.length - ready.length;
  const created = desk.selectedJobIds.size ? null : desk.createdRecord;
  const pack = desk.createdPack;
  const detail = desk.isLoading || desk.eligibleError ? "" : desk.selfBilled ? `${plural(desk.billableJobs.length, "finished job")} not recorded yet.`
    : !desk.billableJobs.length ? "Nothing is waiting to be invoiced." : [ready.length ? `${plural(ready.length, "job")} ready, ${formatGbp(ready.reduce((s, j) => s + (billPrice(j) ?? 0), 0))} before expenses.` : "No job is ready yet.", held ? `${plural(held, "job")} held up.` : ""].filter(Boolean).join(" ");
  const missing = desk.settingsQuery.isError ? [{ text: "Your invoice settings couldn't be loaded, so nothing can be created yet.", retry: desk.settingsQuery.refetch }] : [];
  return (
    <Page title={desk.selfBilled ? `Record an invoice from ${name}` : `Invoice ${name}`} detail={detail} missing={missing} tools={<Go to={INVOICES}><ArrowLeft aria-hidden className="h-3.5 w-3.5" />All invoices</Go>} panelLabel="This invoice"
      panel={created ? (
        <>
          <InvoicePanel inv={created} desk={desk} today={today} title={`Invoice ${created.invoice_number} is ready`} client={{ phone: mainPhone(row), email: invoiceEmail(row) }} />
          {created.status === "draft" && pack && (
            <PanelSection title="Files to send with it">
              <p role="status" className={cn("text-[13px] leading-[18px]", pack.state === "failed" ? "text-warning" : "text-muted-foreground")}>
                {pack.state === "building" ? "Getting the invoice, receipts and PODs ready. You can carry on." : pack.state === "ready" ? "The invoice, receipts and PODs are ready to send." : "They couldn't be prepared yet. This is tried again when you send it."}
              </p>
            </PanelSection>
          )}
        </>
      ) : <Summary desk={desk} client={row} from={from} />}>
      <Jobs desk={desk} from={from} />
      {desk.selectedJobs.length > 0 && (desk.selfBilled
        ? desk.settings && <SelfBill client={client} jobs={desk.selectedJobs} orgId={desk.settings.orgId} onRecorded={() => desk.setSelectedJobIds(new Set())} />
        : <Expenses desk={desk} />)}
    </Page>
  );
}
