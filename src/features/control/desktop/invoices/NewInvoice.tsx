/** An invoice written by hand, for one job or for nothing in the system. Saved as a draft first. */
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatGbp } from "@/lib/formatDisplay";
import { resolveBackTarget } from "@/lib/navigationUtils";
import { useSingleInvoice } from "@/features/invoicing/hooks/useSingleInvoice";
import { dueDateFor, jobRef } from "@/features/invoicing/lib/invoiceMath";
import { ChoiceField, Field, LongField } from "../admin/fields";
import { jobHref } from "../decisions";
import { Fact, Facts, quiet, Suggestion } from "../JobAdvice";
import { Act, Card, Go, textLink } from "../job/parts";
import { Failed, Loading, Page, Pair, PanelLoading, PanelSection } from "../platform/parts";
import { INVOICES, invoiceClientHref } from "./invoices";

const TERMS = [["Due on Receipt", "Due on receipt"], ["Net 7", "7 days"], ["Net 14", "14 days"], ["Net 30", "30 days"], ["Net 60", "60 days"]] as const;
const RATES = [["20", "20%, the usual rate"], ["5", "5%, reduced"], ["0", "0%, zero rated"]] as const;

const NUMBER = "h-[34px] w-full rounded-md border border-input bg-card px-2.5 text-right text-[13px] tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";

export function NewInvoice() {
  const { jobId: routeId } = useParams();
  const [params] = useSearchParams();
  const jobId = routeId || params.get("jobId") || undefined;
  const f = useSingleInvoice(jobId);
  const back = resolveBackTarget(params, jobId ? `/jobs/${jobId}` : INVOICES);
  const tools = <Go to={back}><ArrowLeft aria-hidden className="h-3.5 w-3.5" />Back</Go>;
  if (f.loadError) return <Page title="New invoice" tools={tools}><Failed noun="this job's details" retry={() => window.location.reload()} /></Page>;
  if (f.loading || (jobId && !f.job)) return <Page title="New invoice" tools={tools} panelLabel="This invoice" panel={<PanelLoading />}><Loading rows={6} /></Page>;
  const { job, savedInvoice, saving, lineItems, clientId, gaps } = f;
  const locked = !!savedInvoice || saving;
  const subtotal = lineItems.reduce((s, l) => s + l.quantity * l.unitPrice, 0);
  const vat = subtotal * (f.vatRate / 100);
  const setTerms = (v: string) => { f.setPaymentTerms(v); const due = dueDateFor(f.issueDate, v); if (due) f.setDueDate(due); };
  return (
    <Page
      title={savedInvoice ? `Invoice ${savedInvoice.invoiceNumber} is saved as a draft.` : job ? `Invoice for ${job.vehicle_reg}` : "New invoice"}
      detail={savedInvoice ? "It hasn't been sent to anyone. Send it from the invoices list." : job ? `Job ${jobRef(job)}. Check every line before saving.` : "For work that isn't a job in Axentra. Jobs are better invoiced from the client's page, which adds their expenses."}
      tools={tools} panelLabel="This invoice"
      panel={(
        <>
          <PanelSection>
            <h3 className="text-[17px] font-semibold leading-6 tracking-[-0.01em]">{savedInvoice ? "Saved, not sent" : gaps.length ? "Not ready to save yet" : "Ready to save"}</h3>
            <dl className="space-y-2">
              {f.vatRegistered && <><Pair label="Before VAT" short>{formatGbp(subtotal)}</Pair><Pair label={`VAT at ${f.vatRate}%`} short>{formatGbp(vat)}</Pair></>}
              <Pair label="Total to pay" short>{formatGbp(subtotal + vat)}</Pair>
            </dl>
            {!savedInvoice && (
              <Facts>
                {gaps.map((g) => <Fact key={g} tone="alert">{g}</Fact>)}
                {!f.invoiceSettings ? <Fact tone="none">Your VAT setting is still loading</Fact> : !f.vatRegistered && <Fact tone="none">No VAT is added, because the business isn't VAT registered</Fact>}
                {f.fuelLeftOff && !f.selfBilled && <Fact tone="none">Fuel is left off, because it's included in this client's price</Fact>}
                {!f.clientEmail.trim() && !f.selfBilled && <Fact tone="none">No email address, so you'll need to add one to email it</Fact>}
              </Facts>
            )}
            {savedInvoice ? (
              <Suggestion title="Send it to the client" reason="It's in the invoices list with the other drafts."><Go to={`${INVOICES}?show=draft`} main>Go to drafts</Go><Act disabled={f.generating} onClick={() => void f.handleGeneratePdf()}>{f.generating ? "Preparing" : "Download PDF"}</Act></Suggestion>
            ) : <Act main disabled={saving || gaps.length > 0 || !f.invoiceSettings} onClick={() => void f.handleSave()}>{saving && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}{saving ? "Saving" : "Save draft"}</Act>}
          </PanelSection>
          {job && !savedInvoice && (
            <PanelSection>
              {clientId
                ? <Suggestion title={f.selfBilled ? "Record their invoice when it arrives" : "Use the client's invoice page instead"} reason={f.selfBilled ? "Tick this job on their invoice page and add the PDF they sent." : "It can put several jobs on one invoice, and adds receipts for the expenses you charge."}><Go to={invoiceClientHref(clientId)} main={f.selfBilled}>Open their invoice page</Go></Suggestion>
                : <p className="text-[13px] leading-[18px] text-muted-foreground">This job has no client, so the invoice won't show on anyone's account. <Link className={textLink} to="/control/clients/link-jobs">Link the job to a client</Link></p>}
              <Go to={jobHref(job.id, INVOICES)}>Open job</Go>
            </PanelSection>
          )}
        </>
      )}
    >
      <Card title="Who it's for">
        {job && !savedInvoice && <p className="mb-3 text-[13px] leading-[18px] text-muted-foreground">{clientId ? "These are the client's billing details." : "This job isn't linked to a client, so check who should pay."}</p>}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name" value={f.clientName} onChange={f.setClientName} disabled={locked} required />
          <Field label="Company" value={f.clientCompany} onChange={f.setClientCompany} disabled={locked} />
          <Field label="Email" type="email" value={f.clientEmail} onChange={f.setClientEmail} disabled={locked} />
          <Field label="Address" value={f.clientAddress} onChange={f.setClientAddress} disabled={locked} />
          {f.poRequired && <Field label="Their PO or reference" value={f.clientRef} onChange={(v) => f.setClientRef(v.slice(0, 60))} disabled={locked} required />}
        </div>
      </Card>
      <Card title="What it's for" side={<span className="text-[13px] font-semibold tabular-nums">{formatGbp(subtotal)}</span>}>
        <div className="space-y-2">
          <div aria-hidden className="grid grid-cols-[minmax(0,1fr)_72px_104px_92px_34px] gap-2 text-xs font-medium text-muted-foreground"><span>Description</span><span className="text-right">How many</span><span className="text-right">Price each</span><span className="text-right">Total</span></div>
          {lineItems.map((l, i) => (
            <div key={l.id} className="grid grid-cols-[minmax(0,1fr)_72px_104px_92px_34px] items-center gap-2">
              <input aria-label={`Line ${i + 1} description`} value={l.description} disabled={locked} onChange={(e) => f.handleLineItemChange(l.id, "description", e.target.value)} className={`${NUMBER} !text-left`} />
              <input aria-label={`Line ${i + 1} how many`} type="number" min={1} value={l.quantity} disabled={locked} onChange={(e) => f.handleLineItemChange(l.id, "quantity", parseFloat(e.target.value) || 1)} className={NUMBER} />
              <input aria-label={`Line ${i + 1} price each`} type="number" min={0} step={0.01} value={l.unitPrice || ""} placeholder="0.00" disabled={locked} onChange={(e) => f.handleLineItemChange(l.id, "unitPrice", parseFloat(e.target.value) || 0)} className={NUMBER} />
              <span className="text-right text-[13px] font-semibold tabular-nums">{formatGbp(l.quantity * l.unitPrice)}</span>
              <Button type="button" variant="ghost" size="icon" className="h-[34px] w-[34px] min-h-0 min-w-0 rounded-md text-muted-foreground hover:bg-muted hover:text-destructive" aria-label={`Remove line ${i + 1}`} disabled={locked || lineItems.length === 1} onClick={() => f.removeLineItem(l.id)}><Trash2 aria-hidden className="h-4 w-4" /></Button>
            </div>
          ))}
          {!locked && <Button type="button" variant="outline" size="sm" className={quiet} onClick={f.addLineItem}><Plus aria-hidden className="h-3.5 w-3.5" />Add a line</Button>}
        </div>
      </Card>
      <Card title="Dates and terms">
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          <Field label="Invoice date" type="date" value={f.issueDate} onChange={f.setIssueDate} disabled={locked} required />
          <ChoiceField label="Time to pay" value={f.paymentTerms} onChange={setTerms} disabled={locked} options={TERMS.some(([v]) => v === f.paymentTerms) ? TERMS : [[f.paymentTerms, f.paymentTerms], ...TERMS]} />
          <Field label="Due" type="date" value={f.dueDate} onChange={f.setDueDate} disabled={locked} />
          {f.vatRegistered && <ChoiceField label="VAT" value={String(f.vatRate)} onChange={(v) => f.setVatRate(Number(v))} disabled={locked} options={RATES} />}
        </div>
        <div className="mt-3"><LongField label="Note to the client" value={f.notes} onChange={f.setNotes} disabled={locked} /></div>
      </Card>
    </Page>
  );
}
