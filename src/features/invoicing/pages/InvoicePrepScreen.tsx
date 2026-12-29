import { displayJobNumber } from "@/lib/displayJobNumber";
/**
 * Control Centre — Invoice Preparation
 *
 * Flow:
 *   1. Select a client profile
 *   2. Tick that client's completed, un-invoiced jobs
 *   3. Tick which of those jobs' expenses to recharge (fuel is pre-ticked)
 *   4. Review the invoice — one line per job (transport + its expenses) —
 *      add the client's PO, preview the PDF, and create it
 *   5. Download, email, mark as sent / paid, or cancel any invoice
 *
 * VAT follows the business-level switch (organisations.vat_registered):
 * while it is off, no VAT is charged and none appears on the invoice.
 */
import { format } from "date-fns";
import {
  ControlShell,
  ControlHeader,
  ControlSection,
} from "../../control/components/shared/ControlShell";
import { FilterBar } from "../../control/components/shared/FilterBar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Separator } from "@/components/ui/separator";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ClientPickerCombobox } from "@/features/clients/components/ClientPickerCombobox";
import type { EligibleJob } from "../hooks/useInvoicePrepData";
import { useInvoicePrep } from "../hooks/useInvoicePrep";
import { ExpensePicker } from "../components/ExpensePicker";
import { InvoiceList, InvoiceStatusBadge } from "../components/InvoiceList";
import { InvoiceCorrectionQueue } from "../components/InvoiceCorrectionQueue";
import { ReadyToBillPanel } from "../components/ReadyToBillPanel";
import { RecordSelfBillPanel } from "../components/RecordSelfBillPanel";
import { jobRef } from "../lib/invoiceMath";
import { WarningCallout, RoleScope } from "@/components/ui-kit";
import { InlineError } from "@/components/ui-kit/InlineError";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  FileText,
  ReceiptPoundSterling as Receipt,
  CalendarIcon,
  CheckCircle2,
  Building2,
  Loader2,
  Send,
  Download,
  Package,
  Mail,
  Eye,
} from "lucide-react";
import { cn } from "@/lib/utils";

function fmtGbp(n: number): string {
  return `£${n.toFixed(2)}`;
}

function shortDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "2-digit",
  });
}

/** The date a job became billable: completion, or the Abort confirmation. */
function jobDate(job: EligibleJob): string | null {
  return job.completed_at ?? job.abort_confirmed_at ?? null;
}

/** "Leeds → Bristol" from whatever route ends the job has. */
function routeText(job: EligibleJob): string {
  const from = job.pickup_city || job.pickup_postcode;
  const to = job.delivery_city || job.delivery_postcode;
  return from && to ? `${from} → ${to}` : from || to || "";
}

export function InvoicePrepScreen() {
  const isMobile = useIsMobile();
  const {
    selectedClientId, selectedClient, dateFrom, setDateFrom, dateTo, setDateTo, selectedJobIds,
    setSelectedJobIds, selectedJobs, settings, settingsLoading, vatRegistered, vatRate, clientRef,
    setClientRef, poMissing, createInvoice, isPreviewing, recentInvoices, invoicesLoading, actions, isBusy,
    dialogs, isLoading, eligibleError, fuelNote, expenses, expensesLoading, selectedExpenseIds,
    setExpensesSelected, draft, unpricedSelected, invoiceOverrides, isOverridden, selfBilled,
    isJobSelectable, toggleJob, toggleAll, showInvoiced, setShowInvoiced, billableJobs, invoicedCount,
    visibleJobs, selectableJobs, handleClientChange, handleReinvoice, createDisabled, handleCreateInvoice,
    handlePreviewPdf, createdRecord, createdPack, expensesQuery,
  } = useInvoicePrep();

  // ── Row pieces shared by the phone cards and the desktop table ──
  const renderStatusBadge = (job: EligibleJob) =>
    selfBilled && !job.readiness?.alreadyInvoiced ? (
      <Badge variant="outline" className="text-[9px] text-muted-foreground border-muted-foreground/30">
        Awaiting their invoice
      </Badge>
    ) : (
    <Badge
      variant="outline"
      className={cn(
        "text-[9px]",
        job.readiness?.alreadyInvoiced
          ? "text-muted-foreground border-muted-foreground/30 bg-muted/40"
          : job.readiness?.ready
          ? "text-success border-success/30 bg-success/5"
          : isOverridden(job.id)
          ? "text-primary border-primary/30 bg-primary/5"
          : "text-destructive border-destructive/30 bg-destructive/5",
      )}
      title={job.readiness?.primaryReason}
    >
      {isOverridden(job.id) && !job.readiness?.ready
        ? `Override · ${job.readiness?.primaryReason ?? "blocked"}`
        : job.readiness?.primaryReason ?? job.status.replace(/_/g, " ")}
    </Badge>
  );

  const renderOverride = (job: EligibleJob) =>
    !selfBilled && !job.readiness?.ready && !job.readiness?.alreadyInvoiced && job.status !== "aborted" ? (
      <RoleScope admin>
        <Button
          type="button"
          size="sm"
          variant={isOverridden(job.id) ? "ghost" : "outline"}
          className="relative z-10 h-7 px-2 text-[11px]"
          onClick={(e) => {
            e.stopPropagation();
            if (isOverridden(job.id)) {
              invoiceOverrides.unacknowledge(job.id);
              setSelectedJobIds((prev) => {
                const next = new Set(prev);
                next.delete(job.id);
                return next;
              });
            } else {
              invoiceOverrides.acknowledge(job.id);
            }
          }}
          aria-label={
            isOverridden(job.id)
              ? `Remove override for job ${displayJobNumber(job.external_job_number)}`
              : `Override readiness for job ${displayJobNumber(job.external_job_number)}`
          }
        >
          {isOverridden(job.id) ? "Undo override" : "Override"}
        </Button>
      </RoleScope>
    ) : null;

  const renderPrice = (job: EligibleJob) =>
    job.status === "aborted" ? (
      job.abort_fee != null ? (
        <span className="text-sm font-semibold tabular-nums text-foreground" title="Approved Abort fee">
          {fmtGbp(job.abort_fee)}
          <span className="block text-[11px] font-normal text-muted-foreground">Abort fee</span>
        </span>
      ) : (
        <span className="text-xs text-warning font-medium">Fee not approved</span>
      )
    ) : job.total_price ? (
      <span className="text-sm font-semibold tabular-nums text-foreground">{fmtGbp(job.total_price)}</span>
    ) : (
      <span className="text-xs text-warning font-medium">No price</span>
    );

  return (
    <ControlShell>
      <ControlHeader
        title="Invoice Preparation"
        subtitle="Select a client, tick jobs and expenses, and raise one invoice"
      />

      {/* Step 1: Client selection */}
      <ControlSection title="1. Select Client" description="Pick a client with work waiting, or search for any client profile">
        <div className="mb-4">
          <ReadyToBillPanel
            selectedClientId={selectedClientId}
            onSelect={(id) => {
              if (id !== selectedClientId) handleClientChange(id);
            }}
          />
        </div>
        <div className="max-w-md">
          <ClientPickerCombobox
            value={selectedClientId}
            onSelect={handleClientChange}
          />
        </div>
        {selectedClient && (
          <div className="mt-3 flex items-start gap-3 p-3 rounded-lg bg-muted/50 border border-border">
            <Building2 className="h-5 w-5 text-primary mt-0.5 shrink-0" />
            <div className="min-w-0 text-sm">
              <p className="font-semibold text-foreground">{selectedClient.name}</p>
              {selectedClient.company && (
                <p className="text-muted-foreground">{selectedClient.company}</p>
              )}
              <div className="flex flex-wrap gap-x-4 gap-y-0.5 mt-1 text-xs text-muted-foreground">
                {selectedClient.email && <span>{selectedClient.email}</span>}
                {selectedClient.phone && <span>{selectedClient.phone}</span>}
              </div>
              {selectedClient.address && (
                <p className="text-xs text-muted-foreground mt-1">{selectedClient.address}</p>
              )}
            </div>
          </div>
        )}
      </ControlSection>

      {/* Step 2: Filters & Job list */}
      {selectedClient && (
        <>
          <FilterBar>
            <div className="flex items-center gap-2 flex-wrap">
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5">
                    <CalendarIcon className="h-3.5 w-3.5" />
                    {dateFrom ? format(dateFrom, "dd MMM yy") : "From"}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={dateFrom}
                    onSelect={setDateFrom}
                    className={cn("p-3 pointer-events-auto")}
                  />
                </PopoverContent>
              </Popover>
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5">
                    <CalendarIcon className="h-3.5 w-3.5" />
                    {dateTo ? format(dateTo, "dd MMM yy") : "To"}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="single"
                    selected={dateTo}
                    onSelect={setDateTo}
                    className={cn("p-3 pointer-events-auto")}
                  />
                </PopoverContent>
              </Popover>
              {(dateFrom || dateTo) && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => {
                    setDateFrom(undefined);
                    setDateTo(undefined);
                  }}
                >
                  Clear dates
                </Button>
              )}
              <span className="text-xs text-muted-foreground ml-auto">
                {billableJobs.length} {selfBilled ? "not yet recorded" : "to invoice"}
                {invoicedCount > 0 && (
                  <>
                    {" · "}
                    <button
                      type="button"
                      className="underline underline-offset-2 hover:text-foreground"
                      onClick={() => setShowInvoiced((v) => !v)}
                      aria-pressed={showInvoiced}
                    >
                      {showInvoiced ? "Hide" : "Show"} {invoicedCount} already invoiced
                    </button>
                  </>
                )}
              </span>
            </div>
          </FilterBar>

          <ControlSection
            title="2. Select Jobs"
            description={
              selfBilled
                ? "Tick the jobs on their invoice"
                : "Completed moves and approved Abort-fee claims for this client"
            }
            flush
          >
            {selfBilled && (
              <div className="p-3 pb-0">
                <WarningCallout severity="info">
                  {(selectedClient?.company || selectedClient?.name || "This client").trim()} invoices you themselves
                  (self-billing), so you don't raise an invoice. When their paid invoice arrives, tick its jobs
                  and record it below — the income then shows in your accounts.
                </WarningCallout>
              </div>
            )}
            {isLoading && (
              <div className="p-6 text-center text-sm text-muted-foreground">
                Loading jobs…
              </div>
            )}
            {!isLoading && eligibleError && (
              <div className="p-6 text-center text-sm text-destructive" role="alert">
                Could not load this client's jobs: {(eligibleError as Error).message}
              </div>
            )}
            {!isLoading && !eligibleError && visibleJobs.length === 0 && (
              <div className="p-6 text-center text-sm text-muted-foreground">
                {invoicedCount > 0
                  ? "Everything for this client is already invoiced."
                  : "No jobs to invoice for this client."}
              </div>
            )}
            {!isLoading && visibleJobs.length > 0 && (
              isMobile ? (
                /* Phone: one tappable card per job */
                <ul className="divide-y divide-border">
                  {visibleJobs.map((job) => {
                    const selectable = isJobSelectable(job);
                    const checked = selectedJobIds.has(job.id);
                    return (
                      <li key={job.id}>
                        <div
                          className={cn(
                            "relative flex gap-3 px-4 py-3 transition-colors focus-within:ring-2 focus-within:ring-inset focus-within:ring-primary",
                            selectable ? "cursor-pointer active:bg-muted" : "opacity-60",
                            checked && "bg-primary/5",
                          )}
                        >
                          <input type="checkbox" id={`invoice-select-${job.id}`} checked={checked} disabled={!selectable}
                            className="mt-0.5 h-5 w-5 shrink-0 accent-primary"
                            aria-label={`Select job ${displayJobNumber(job.external_job_number)}`}
                            onChange={() => toggleJob(job.id)}
                            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); toggleJob(job.id); } }}
                          />
                          <label htmlFor={`invoice-select-${job.id}`} className="absolute inset-0 cursor-pointer">
                            <span className="sr-only">Select job {displayJobNumber(job.external_job_number)}</span>
                          </label>
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-sm font-semibold text-foreground">
                                {displayJobNumber(job.external_job_number)}
                              </span>
                              <span className="shrink-0 text-right">{renderPrice(job)}</span>
                            </div>
                            <p className="text-xs text-foreground">
                              {job.vehicle_reg}
                              <span className="text-muted-foreground"> {job.vehicle_make} {job.vehicle_model}</span>
                            </p>
                            <p className="text-xs text-muted-foreground">
                              {routeText(job)}
                              {routeText(job) ? " · " : ""}
                              {shortDate(jobDate(job))}
                              {(job.receiptCount ?? 0) > 0 ? ` · ${job.receiptCount} receipt${job.receiptCount === 1 ? "" : "s"}` : ""}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              {renderStatusBadge(job)}
                              {renderOverride(job)}
                            </div>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                /* Tablet / desktop: table */
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-10">
                          <Checkbox
                            checked={
                              selectableJobs.length > 0 &&
                              selectedJobIds.size === selectableJobs.length
                            }
                            onCheckedChange={toggleAll}
                            aria-label="Select all"
                          />
                        </TableHead>
                        <TableHead className="text-[11px] font-medium uppercase tracking-wider">Job</TableHead>
                        <TableHead className="text-[11px] font-medium uppercase tracking-wider">Vehicle</TableHead>
                        <TableHead className="text-[11px] font-medium uppercase tracking-wider">Completed / Aborted</TableHead>
                        <TableHead className="text-[11px] font-medium uppercase tracking-wider text-right">Price</TableHead>
                        <TableHead className="text-[11px] font-medium uppercase tracking-wider text-right">Receipts</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleJobs.map((job) => (
                        <TableRow
                          key={job.id}
                          className={cn(
                            "cursor-pointer transition-colors",
                            selectedJobIds.has(job.id) ? "bg-primary/5 hover:bg-primary/10" : "hover:bg-muted/50",
                          )}
                          onClick={() => toggleJob(job.id)}
                        >
                          <TableCell>
                            <Checkbox
                              checked={selectedJobIds.has(job.id)}
                              disabled={!isJobSelectable(job)}
                              onCheckedChange={() => toggleJob(job.id)}
                              aria-label={`Select job ${displayJobNumber(job.external_job_number)}`}
                            />
                          </TableCell>
                          <TableCell>
                            <div className="min-w-0 flex items-center flex-wrap gap-1.5">
                              <span className="text-sm font-medium text-foreground">
                                {displayJobNumber(job.external_job_number)}
                              </span>
                              {renderStatusBadge(job)}
                              {renderOverride(job)}
                            </div>
                          </TableCell>
                          <TableCell>
                            <span className="text-xs text-foreground">{job.vehicle_reg}</span>
                            <span className="text-xs text-muted-foreground ml-1.5">
                              {job.vehicle_make} {job.vehicle_model}
                            </span>
                          </TableCell>
                          <TableCell>
                            <span className="text-xs text-muted-foreground">{shortDate(jobDate(job))}</span>
                          </TableCell>
                          <TableCell className="text-right">{renderPrice(job)}</TableCell>
                          <TableCell className="text-right">
                            <span className="text-xs tabular-nums text-muted-foreground">{job.receiptCount ?? 0}</span>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )
            )}
          </ControlSection>
        </>
      )}


      {/* Created-invoice success card — independent of job selection, which
          is cleared on creation. This is where the invoice gets downloaded. */}
      {!!createdRecord && (
        <div className="p-4 rounded-lg border border-success/30 bg-success/5 space-y-3">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="h-5 w-5 text-success shrink-0" />
            <div>
              <p className="flex flex-wrap items-center gap-2 text-sm text-foreground font-semibold">
                Invoice {createdRecord.invoice_number} created
                <InvoiceStatusBadge invoice={createdRecord} />
              </p>
              <p className="text-xs text-muted-foreground">
                {createdRecord.client_company || createdRecord.client_name} ·{" "}
                {fmtGbp(Number(createdRecord.total ?? 0))}
                {createdRecord.status === "draft" &&
                  " · Email it, or mark it as sent once you have delivered it — that locks the invoice."}
              </p>
              {createdRecord.status === "draft" && createdPack && (
                <p
                  role="status"
                  className={cn(
                    "mt-1 flex items-center gap-1.5 text-xs",
                    createdPack.state === "failed" ? "text-warning" : "text-muted-foreground",
                  )}
                >
                  {createdPack.state === "building" && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
                  {createdPack.state === "ready" && <CheckCircle2 className="h-3 w-3 text-success" aria-hidden />}
                  {createdPack.state === "building"
                    ? `Pack: ${createdPack.message.replace(/…$/, "")} — you can carry on; it's ready before you send.`
                    : createdPack.state === "ready"
                    ? "Pack ready (invoice, receipts and PODs) — sending will be quick."
                    : `Pack couldn't be prepared yet (${createdPack.error}). It will be tried again when you send.`}
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              onClick={() => actions.downloadPdf(createdRecord)}
              disabled={isBusy(createdRecord)}
              size="sm"
              className="gap-1.5"
            >
              {isBusy(createdRecord, "pdf") ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              Download Invoice PDF
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => actions.downloadPack(createdRecord)}
              disabled={isBusy(createdRecord)}
              className="gap-1.5"
            >
              {isBusy(createdRecord, "pack") ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Package className="h-4 w-4" />
              )}
              Download Pack (PDF + Receipt Files)
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => actions.email(createdRecord)}
              disabled={isBusy(createdRecord)}
              className="gap-1.5"
            >
              <Mail className="h-4 w-4" />
              Email Invoice
            </Button>
            {createdRecord.status === "draft" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => actions.markSent(createdRecord)}
                disabled={isBusy(createdRecord)}
                className="gap-1.5"
              >
                {isBusy(createdRecord, "sent") ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                Mark as Sent
              </Button>
            )}
          </div>
        </div>
      )}

      {selfBilled && selectedJobs.length > 0 && selectedClient && settings && (
        <ControlSection title="3. Record their paid invoice" description="Match it to exactly what they paid">
          <RecordSelfBillPanel
            client={selectedClient}
            jobs={selectedJobs}
            orgId={settings.orgId}
            onRecorded={() => setSelectedJobIds(new Set())}
          />
        </ControlSection>
      )}

      {!selfBilled && selectedJobs.length > 0 && (
        <>
          {/* Step 3: Rechargeable expenses */}
          <ControlSection
            title="3. Rechargeable Expenses"
            description="Tick the expenses to bill on this invoice. Only ticked expenses and their receipts are included."
            flush
          >
            {fuelNote && (
              <div className="p-3 pb-0">
                <WarningCallout severity="info">{fuelNote}</WarningCallout>
              </div>
            )}
            {expensesQuery.isError ? (
              <InlineError
                title="Expenses for these jobs didn't load"
                action={<Button type="button" size="sm" variant="outline" className="min-h-11" onClick={() => void expensesQuery.refetch()}>Try again</Button>}
              >
                The invoice can't be created until they do, so nothing is left off it.
              </InlineError>
            ) : (
            <ExpensePicker
              jobs={selectedJobs}
              expenses={expenses}
              selectedIds={selectedExpenseIds}
              vatRegistered={vatRegistered}
              isLoading={expensesLoading}
              onToggle={(id, selected) => setExpensesSelected([id], selected)}
              onSetMany={setExpensesSelected}
            />
            )}
          </ControlSection>

          {unpricedSelected.length > 0 && (
            <WarningCallout severity="critical">
              {unpricedSelected.map((j) => jobRef(j)).join(", ")}{" "}
              {unpricedSelected.length === 1 ? "has" : "have"} no price. Set the price on the job, or untick it,
              before creating the invoice.
            </WarningCallout>
          )}

          <div className="rounded-xl border border-border bg-card px-3 py-2 text-sm font-medium">
            {selectedJobs.length} {selectedJobs.length === 1 ? "job" : "jobs"} selected
          </div>

          {/* Step 4: Invoice preview */}
          <ControlSection title="4. Invoice Preview" description="One line per job: transport plus its ticked expenses">
            <div className="space-y-3">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-[11px] font-medium uppercase tracking-wider">
                        Job / Description
                      </TableHead>
                      <TableHead className="text-[11px] font-medium uppercase tracking-wider text-right">
                        Transport
                      </TableHead>
                      <TableHead className="text-[11px] font-medium uppercase tracking-wider text-right">
                        Expenses
                      </TableHead>
                      <TableHead className="text-[11px] font-medium uppercase tracking-wider text-right">
                        Total
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {draft.lineItems.map((line) => (
                      <TableRow key={line.job_id}>
                        <TableCell>
                          <span className="text-sm text-foreground font-medium">{line.description}</span>
                          {!!line.detail && (
                            <div className="text-xs text-muted-foreground mt-0.5">{line.detail}</div>
                          )}
                        </TableCell>
                        <TableCell className="text-right text-sm tabular-nums">
                          {line.amount ? fmtGbp(line.amount) : "—"}
                        </TableCell>
                        <TableCell className="text-right text-sm tabular-nums text-muted-foreground">
                          {line.expense_amount ? fmtGbp(line.expense_amount) : "—"}
                        </TableCell>
                        <TableCell className="text-right">
                          <span className="text-sm font-semibold tabular-nums">
                            {fmtGbp(line.amount + (line.expense_amount ?? 0))}
                          </span>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              <Separator />

              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                {/* Client reference */}
                <div className="w-full max-w-xs space-y-1.5">
                  <Label htmlFor="invoice-client-ref" className="text-xs">
                    Client PO / reference{selectedClient?.po_required ? " (required)" : " (optional)"}
                  </Label>
                  <Input
                    id="invoice-client-ref"
                    value={clientRef}
                    onChange={(e) => setClientRef(e.target.value)}
                    placeholder="e.g. PO-4500123"
                    maxLength={60}
                    aria-invalid={poMissing}
                    className={cn("h-8 text-sm", poMissing && "border-destructive")}
                  />
                  {poMissing && (
                    <p className="text-xs text-destructive">
                      This client needs a PO or reference on every invoice.
                    </p>
                  )}
                </div>

                {/* Totals */}
                <div className="space-y-2 w-full max-w-xs sm:ml-auto">
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Transport</span>
                    <span className="tabular-nums">{fmtGbp(draft.transportTotal)}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-muted-foreground">Rechargeable expenses</span>
                    <span className="tabular-nums">{fmtGbp(draft.expensesTotal)}</span>
                  </div>
                  {vatRegistered ? (
                    <>
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">Subtotal</span>
                        <span className="font-semibold tabular-nums">{fmtGbp(draft.subtotal)}</span>
                      </div>
                      <div className="flex justify-between text-sm">
                        <span className="text-muted-foreground">VAT ({vatRate}%)</span>
                        <span className="font-semibold tabular-nums">{fmtGbp(draft.vatAmount)}</span>
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {settingsLoading
                        ? "Checking VAT status…"
                        : "Not VAT registered — no VAT is charged. Turn this on in the organisation profile when you register."}
                    </p>
                  )}
                  <Separator />
                  <div className="flex justify-between text-base font-bold">
                    <span>{vatRegistered ? "Total" : "Total due"}</span>
                    <span className="text-primary tabular-nums">{fmtGbp(draft.total)}</span>
                  </div>
                </div>
              </div>

              {/* Info strip + actions */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <div className="flex items-center gap-4 text-xs text-muted-foreground">
                  <div className="flex items-center gap-1">
                    <Receipt className="h-3.5 w-3.5" />
                    {draft.expenseLines.length} expense{draft.expenseLines.length !== 1 ? "s" : ""}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    onClick={() => void handlePreviewPdf()}
                    disabled={isPreviewing || expensesLoading || expensesQuery.isError}
                    className="gap-2"
                  >
                    {isPreviewing ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                    Preview PDF
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => void handleCreateInvoice()}
                    disabled={createDisabled}
                    className="gap-2"
                  >
                    {createInvoice.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <FileText className="h-4 w-4" />
                    )}
                    Create Draft
                  </Button>
                  <Button
                    onClick={() => void handleCreateInvoice({ thenEmail: true })}
                    disabled={createDisabled}
                    className="gap-2"
                  >
                    {createInvoice.isPending ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Mail className="h-4 w-4" />
                    )}
                    Create &amp; Email
                  </Button>
                </div>
              </div>
            </div>
          </ControlSection>
        </>
      )}

      <InvoiceCorrectionQueue onReview={(invoice, reason) => actions.cancel(invoice, reason)} />

      {/* Every invoice and credit note, with status + actions */}
      <ControlSection
        title="Invoices"
        description="Download, email, record payment for, or cancel any invoice"
        flush
      >
        <InvoiceList
          invoices={recentInvoices}
          isLoading={invoicesLoading}
          actions={actions}
          isBusy={isBusy}
          onReinvoice={handleReinvoice}
        />
      </ControlSection>

      {dialogs}
    </ControlShell>
  );
}
