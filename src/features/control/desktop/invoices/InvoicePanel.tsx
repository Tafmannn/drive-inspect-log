/** The side panel for one invoice: where it stands, the next step, and everything else that can be done to it. */
import { ChevronDown, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { formatGbp } from "@/lib/formatDisplay";
import { activeInvoiceEmail } from "@/features/invoicing/api/invoiceEmailQueue";
import type { InvoicePrep } from "@/features/invoicing/hooks/useInvoicePrep";
import type { InvoiceRecord } from "@/features/invoicing/hooks/useInvoices";
import { quiet, Fact, Facts, Suggestion } from "../JobAdvice";
import { Act, textLink } from "../job/parts";
import { Pair, PanelSection } from "../platform/parts";
import { dayText } from "../platform/when";
import { amountText, billedTo, invoiceFacts, statusOf } from "./invoices";

type Desk = Pick<InvoicePrep, "actions" | "isBusy" | "handleReinvoice">;
export interface PanelClient { phone: string | null; email: string | null; }

function NextStep({ inv, desk, today, client, waiting }: { inv: InvoiceRecord; desk: Desk; today: string; client?: PanelClient; waiting: boolean }) {
  const { actions, handleReinvoice } = desk;
  const busy = desk.isBusy(inv);
  const s = statusOf(inv, today).key;
  if (s === "draft") {
    return (
      <Suggestion title="Check it, then send it" reason={waiting ? "An email for it is already on its way." : "You confirm the address before anything goes. Once it's sent it can't be edited."}>
        <Act main disabled={busy || waiting} onClick={() => actions.email(inv)}>Email it</Act>
        <Act disabled={busy || waiting} onClick={() => actions.markSent(inv)}>{desk.isBusy(inv, "sent") ? "Saving" : "I've sent it myself"}</Act>
      </Suggestion>
    );
  }
  if (s === "overdue") {
    return (
      <Suggestion title="Ask when it will be paid" reason={client?.phone ? undefined : "There's no phone number on the client's record. You can send the invoice again."}>
        {client?.phone && <a className="inline-flex h-[34px] items-center rounded-md bg-primary px-3 text-[13px] font-semibold text-primary-foreground hover:bg-primary/90" href={`tel:${client.phone.replace(/\s/g, "")}`}>Call {client.phone}</a>}
        <Act main={!client?.phone} disabled={busy || waiting} onClick={() => actions.email(inv)}>Send it again</Act>
        <Act disabled={busy || waiting} onClick={() => actions.recordPayment(inv)}>It's been paid</Act>
      </Suggestion>
    );
  }
  if (s === "sent") return <div className="flex flex-wrap gap-2"><Act main disabled={busy || waiting} onClick={() => actions.recordPayment(inv)}>Record payment</Act></div>;
  if (s === "cancelled" && !inv.self_billed) return <Suggestion title="Invoice these jobs again" reason="Any already on another invoice are left out."><Act main onClick={() => void handleReinvoice(inv)}>Start a new invoice</Act></Suggestion>;
  return null;
}

/** The same rules as the phone list for what each kind of invoice allows. */
export function MoreActions({ inv, desk, today }: { inv: InvoiceRecord; desk: Desk; today: string }) {
  const { actions } = desk;
  const busy = desk.isBusy(inv);
  const s = statusOf(inv, today).key;
  const credit = s === "credit";
  const theirs = !!inv.self_billed;
  const request = actions.emailRequest?.(inv);
  const waiting = activeInvoiceEmail(request?.status);
  const live = s !== "cancelled";
  return (
    <div className="flex flex-wrap gap-2">
      <Act disabled={busy} onClick={() => actions.downloadPdf(inv)}>{desk.isBusy(inv, "pdf") && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}Download PDF</Act>
      {!(theirs && !live) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="sm" className={quiet} disabled={busy} aria-label={`More for ${inv.invoice_number}`}>{busy && !desk.isBusy(inv, "pdf") ? <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" /> : null}More<ChevronDown aria-hidden className="h-3.5 w-3.5" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {!credit && !theirs && <DropdownMenuItem onSelect={() => actions.downloadPack(inv)}>Download with receipts</DropdownMenuItem>}
            {live && !theirs && s !== "draft" && <DropdownMenuItem disabled={waiting} onSelect={() => actions.email(inv)}>Email to client</DropdownMenuItem>}
            {(s !== "draft" || request) && live && !theirs && <DropdownMenuItem onSelect={() => actions.checkDelivery(inv)}>Check the email arrived</DropdownMenuItem>}
            {request?.status === "awaiting_pack" && <DropdownMenuItem onSelect={() => actions.resumeEmailPack?.(inv)}>Finish preparing the email</DropdownMenuItem>}
            {(request?.status === "awaiting_pack" || request?.status === "queued") && <DropdownMenuItem onSelect={() => actions.cancelEmailRequest?.(inv)}>Stop the waiting email</DropdownMenuItem>}
            {!credit && !theirs && s === "paid" && <DropdownMenuItem disabled={waiting} onSelect={() => actions.undoPayment(inv)}>Undo payment</DropdownMenuItem>}
            {!credit && live && <><DropdownMenuSeparator /><DropdownMenuItem disabled={waiting} className="text-destructive focus:text-destructive" onSelect={() => actions.cancel(inv)}>{theirs ? "Cancel this record" : "Cancel invoice"}</DropdownMenuItem></>}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

const money = (n: number | null | undefined) => (n == null ? "Not known" : formatGbp(Number(n)));

export function InvoicePanel({ inv, desk, today, client, title }: { inv: InvoiceRecord; desk: Desk; today: string; client?: PanelClient; title?: string }) {
  const request = desk.actions.emailRequest?.(inv);
  const waiting = activeInvoiceEmail(request?.status);
  const jobs = Array.isArray(inv.line_items) ? inv.line_items.length : null;
  const s = statusOf(inv, today);
  const email = inv.client_email ?? client?.email ?? null;
  return (
    <>
      <PanelSection>
        <div className="min-w-0"><h3 className="break-words text-[17px] font-semibold leading-6 tracking-[-0.01em]">{title ?? `${amountText(inv)} from ${billedTo(inv)}`}</h3><p className="text-[13px] text-muted-foreground">{inv.invoice_number}, {s.text.replace(/^./, (c) => c.toLowerCase())}</p></div>
        <Facts>{invoiceFacts(inv, today, request).map((f) => <Fact key={f.text} tone={f.tone}>{f.text}</Fact>)}</Facts>
        <NextStep inv={inv} desk={desk} today={today} client={client} waiting={waiting} />
        <MoreActions inv={inv} desk={desk} today={today} />
      </PanelSection>
      <PanelSection title="On the invoice">
        <dl className="space-y-2">
          <Pair label="Issued" short>{inv.issue_date ? dayText(inv.issue_date, today) : "Not recorded"}</Pair>
          {jobs != null && jobs > 0 && <Pair label="Lines" short>{jobs}</Pair>}
          {!!inv.expenses_total && <Pair label="Expenses charged" short>{money(inv.expenses_total)}</Pair>}
          {!!inv.vat_amount && <Pair label="VAT" short>{money(inv.vat_amount)}</Pair>}
          <Pair label="Total" short>{amountText(inv)}</Pair>
          <Pair label="Their reference" tone={inv.client_ref ? undefined : "muted"}>{inv.client_ref || <span className="font-normal">None</span>}</Pair>
          {inv.payment_reference && <Pair label="Payment reference">{inv.payment_reference}</Pair>}
        </dl>
      </PanelSection>
      <PanelSection title="Contact">
        <dl className="space-y-2">
          <Pair label="Billed to">{billedTo(inv)}</Pair>
          <Pair label="Email" tone={email ? undefined : "muted"}>{email ? <a className={textLink} href={`mailto:${email}`}>{email}</a> : <span className="font-normal">Not added</span>}</Pair>
          {client?.phone && <Pair label="Phone"><a className={textLink} href={`tel:${client.phone.replace(/\s/g, "")}`}>{client.phone}</a></Pair>}
        </dl>
      </PanelSection>
    </>
  );
}
