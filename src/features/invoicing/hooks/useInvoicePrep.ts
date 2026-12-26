/**
 * Everything Invoice Prep does, apart from how it looks: the client, the ticked jobs and
 * expenses, the draft, and creating or previewing the invoice. The touch screen and the
 * desktop page both run on this, so they can only ever raise the same invoice.
 */
import { useState, useMemo, useEffect, useRef } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { useEligibleJobs, type EligibleJob } from "./useInvoicePrepData";
import { useCreateInvoice } from "./useCreateInvoice";
import { useInvoices, type InvoiceRecord } from "./useInvoices";
import { useBillableExpenses, useOrgInvoiceSettings } from "./useInvoiceSettings";
import { useInvoiceActions } from "./useInvoiceActions";
import { isSelfBilled } from "@/lib/billingMethod";
import { getInvoiceJobIds } from "../api/createInvoice";
import { startPackInBackground, usePackState } from "../api/packPreparation";
import { fuelPolicyInvoiceNote, rechargeCategoriesFor } from "@/lib/fuelPolicy";
import { settingsToPdfFields } from "../api/invoiceDocument";
import { downloadBlob } from "../api/receiptExport";
import {
  buildInvoiceDraft,
  DEFAULT_VAT_RATE,
  dueDateFor,
  jobRef,
  jobsHeaderSubtitle,
  paymentTermsLabel,
  type InvoiceDraft,
} from "../lib/invoiceMath";
import type { Client } from "@/lib/clientApi";
import { useClients } from "@/hooks/useClients";
import { useEvidenceOverrides } from "@/hooks/useEvidenceOverrides";
import { toast } from "@/hooks/use-toast";
import { generateInvoicePdf, type InvoiceData } from "@/lib/invoicePdf";

function todayIso(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The invoice row exactly as createMultiJobInvoice wrote it, without a refetch. */
function draftToRecord(args: {
  invoiceId: string;
  invoiceNumber: string;
  orgId: string;
  client: Client;
  clientRef: string;
  issueDate: string;
  dueDate: string | null;
  paymentTerms: string | null;
  vatRegistered: boolean;
  draft: InvoiceDraft;
}): InvoiceRecord {
  const { client, draft } = args;
  return {
    id: args.invoiceId,
    org_id: args.orgId,
    client_id: client.id,
    invoice_number: args.invoiceNumber,
    client_name: client.name,
    client_company: client.company ?? null,
    client_email: client.billing_email || client.email || null,
    client_address: client.billing_address || client.address || null,
    client_ref: args.clientRef || null,
    issue_date: args.issueDate,
    due_date: args.dueDate,
    payment_terms: args.paymentTerms,
    line_items: draft.lineItems,
    subtotal: draft.subtotal,
    expenses_total: draft.expensesTotal,
    vat_registered: args.vatRegistered,
    vat_rate: draft.vatRate,
    vat_amount: draft.vatAmount,
    total: draft.total,
    notes: null,
    status: "draft",
    document_type: "invoice",
    created_at: new Date().toISOString(),
  };
}

/** `onClientChange` hears about every client chosen here, for a page that keeps it in its address. */
export function useInvoicePrep(opts: { onClientChange?: (id: string | null) => void } = {}) {
  const [searchParams] = useSearchParams();
  const correctionClientId = searchParams.get("clientId");
  const correctionJobId = searchParams.get("abortCorrectionJob");
  const { key: visit } = useLocation();
  const linkApplied = useRef<string | null>(null);
  const correctionAutoSelected = useRef<string | null>(null);
  // Client selection
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const clientsQuery = useClients();
  const allClients = clientsQuery.data;
  const selectedClient = useMemo(
    () => allClients?.find((c) => c.id === selectedClientId) ?? null,
    [allClients, selectedClientId]
  );

  // Date filters
  const [dateFrom, setDateFrom] = useState<Date | undefined>(undefined);
  const [dateTo, setDateTo] = useState<Date | undefined>(undefined);

  // Job selection
  const [selectedJobIds, setSelectedJobIds] = useState<Set<string>>(new Set());

  // Business-level invoice settings: the VAT switch + footer identity.
  const settingsQuery = useOrgInvoiceSettings();
  const { data: settings, isLoading: settingsLoading } = settingsQuery;
  const vatRegistered = settings?.vatRegistered === true;
  // Only used while VAT registered. Fixed at the UK standard rate — never typed per
  // invoice, so a slip can't put a wrong VAT figure on a legal document.
  const vatRate = DEFAULT_VAT_RATE;

  // Client's PO / reference for this invoice
  const [clientRef, setClientRef] = useState("");

  const createInvoice = useCreateInvoice();
  // The invoice that was just created. Job selection is cleared after
  // creation (the jobs stop being eligible), so the success card works from
  // this record — replaced by the live list row once that has refreshed.
  const [createdInvoice, setCreatedInvoice] = useState<InvoiceRecord | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);

  // Every invoice + credit note (re-downloadable at any time)
  const invoicesQuery = useInvoices(200);
  const { data: recentInvoices, isLoading: invoicesLoading } = invoicesQuery;
  const { actions, isBusy, dialogs } = useInvoiceActions(settings);

  // Fetch eligible jobs
  const jobsQuery = useEligibleJobs(selectedClient, {
    dateFrom: dateFrom?.toISOString(),
    dateTo: dateTo?.toISOString(),
  });

  const { data: eligibleJobs, isLoading, isFetching: jobsRefreshing, error: eligibleError } = jobsQuery;
  const jobs = useMemo(() => eligibleJobs ?? [], [eligibleJobs]);

  // A link can open Invoice Prep on a client. It chooses once for each visit, so that
  // picking someone else afterwards isn't undone.
  useEffect(() => {
    if (!correctionClientId || !allClients?.some((client) => client.id === correctionClientId)) return;
    if (linkApplied.current === visit) return;
    linkApplied.current = visit;
    if (selectedClientId !== correctionClientId) {
      setSelectedClientId(correctionClientId);
      setSelectedJobIds(new Set());
    }
  }, [allClients, correctionClientId, selectedClientId, visit]);

  // An Abort invoice correction also names the job.
  // Only preselect a job that is actually returned as eligible for that client.
  useEffect(() => {
    if (!correctionJobId || !correctionClientId || selectedClientId !== correctionClientId
        || !eligibleJobs || correctionAutoSelected.current === correctionJobId) return;
    const target = eligibleJobs.find((job) => job.id === correctionJobId);
    if (!target || !target.readiness?.ready || target.readiness?.alreadyInvoiced) return;
    setSelectedJobIds(new Set([correctionJobId]));
    correctionAutoSelected.current = correctionJobId;
  }, [correctionJobId, correctionClientId, selectedClientId, eligibleJobs]);

  // Re-invoicing a cancelled invoice: once that client's eligible jobs load, tick the
  // cancelled invoice's jobs that are invoice-ready and not on another live invoice.
  const [reinvoice, setReinvoice] = useState<{ clientId: string; jobIds: string[]; invoiceNumber: string } | null>(null);
  useEffect(() => {
    if (!reinvoice || selectedClientId !== reinvoice.clientId || !eligibleJobs) return;
    // A list remembered from before the cancellation still calls these jobs invoiced.
    if (jobsRefreshing || eligibleError) return;
    const wanted = new Set(reinvoice.jobIds);
    const ready = eligibleJobs.filter(
      (j) => wanted.has(j.id) && j.readiness?.ready && !j.readiness?.alreadyInvoiced,
    );
    setSelectedJobIds(new Set(ready.map((j) => j.id)));
    const skipped = reinvoice.jobIds.length - ready.length;
    toast({
      title: ready.length > 0 ? `Re-invoicing ${reinvoice.invoiceNumber}` : `Nothing to re-invoice from ${reinvoice.invoiceNumber}`,
      description:
        skipped > 0
          ? `${ready.length} job${ready.length === 1 ? "" : "s"} ticked. ${skipped} could not be: already on another invoice, not invoice-ready, or no longer this client's. Check the list below.`
          : `${ready.length} job${ready.length === 1 ? "" : "s"} ticked. Review the lines and expenses, then create the invoice.`,
      variant: ready.length > 0 ? undefined : "destructive",
    });
    setReinvoice(null);
  }, [reinvoice, selectedClientId, eligibleJobs, jobsRefreshing, eligibleError]);

  const selectedJobs = useMemo(
    () => jobs.filter((j) => selectedJobIds.has(j.id)),
    [jobs, selectedJobIds]
  );
  const selectedJobIdList = useMemo(() => selectedJobs.map((j) => j.id), [selectedJobs]);

  // The link is only a convenience: server-side invoice checks still reverify
  // the approved Abort fee and whether a previous invoice was fully cancelled.
  // Expenses that can be recharged for the selected jobs. Fuel is ticked by
  // default only for clients who pay fuel separately (clients.fuel_policy =
  // 'recharged', the default); an explicit tick/untick by the admin always wins.
  const clientFuelPolicy = selectedClient?.fuel_policy;
  const rechargeDefaults = useMemo(() => rechargeCategoriesFor(clientFuelPolicy), [clientFuelPolicy]);
  const fuelNote = useMemo(
    () => fuelPolicyInvoiceNote(clientFuelPolicy, selectedClient?.company || selectedClient?.name || "this client"),
    [clientFuelPolicy, selectedClient?.company, selectedClient?.name],
  );
  const expensesQuery = useBillableExpenses(selectedJobIdList);
  const { data: billableExpenses, isLoading: expensesLoading } = expensesQuery;
  const [expenseOverrides, setExpenseOverrides] = useState<Map<string, boolean>>(new Map());
  const expenses = useMemo(() => billableExpenses ?? [], [billableExpenses]);
  const selectedExpenseIds = useMemo(() => {
    const ids = new Set<string>();
    for (const e of expenses) {
      const picked = expenseOverrides.get(e.id) ?? rechargeDefaults.includes(e.category);
      if (picked) ids.add(e.id);
    }
    return ids;
  }, [expenses, expenseOverrides, rechargeDefaults]);
  const selectedExpenses = useMemo(
    () => expenses.filter((e) => selectedExpenseIds.has(e.id)),
    [expenses, selectedExpenseIds]
  );
  const setExpensesSelected = (ids: string[], selected: boolean) =>
    setExpenseOverrides((prev) => {
      const next = new Map(prev);
      ids.forEach((id) => next.set(id, selected));
      return next;
    });

  // The invoice as it will be created
  const draft = useMemo(
    () => buildInvoiceDraft({ jobs: selectedJobs, expenses: selectedExpenses, vatRegistered, vatRate }),
    [selectedJobs, selectedExpenses, vatRegistered, vatRate]
  );

  // A job with no price can't be invoiced: an unknown amount is never billed as £0.
  const unpricedSelected = useMemo(
    () => selectedJobs.filter((j) => j.status !== "aborted" && !(Number(j.total_price) > 0)),
    [selectedJobs],
  );

  const poMissing = !!selectedClient?.po_required && !clientRef.trim();

  // Admin override (UI-only): allow selecting jobs that are not invoice-ready.
  // Acknowledgements are scoped to this Invoice Prep screen and persist for
  // the session. Already-invoiced rows can never be overridden.
  const invoiceOverrides = useEvidenceOverrides("invoice-prep");
  const isOverridden = (jobId: string) => invoiceOverrides.isAcknowledged(jobId);

  // Self-billing clients (e.g. Movex) invoice themselves: we record their paid invoice
  // against the jobs instead of raising one, so evidence/readiness rules don't apply.
  const selfBilled = isSelfBilled(selectedClient);

  const isJobSelectable = (job: EligibleJob) => {
    if (job.readiness?.alreadyInvoiced) return false;
    if (selfBilled) return true;
    if (job.readiness?.ready) return true;
    // An Abort is billable only once its fee is approved: no override.
    if (job.status === "aborted") return false;
    return isOverridden(job.id);
  };

  // Toggle helpers
  const toggleJob = (id: string) => {
    const job = jobs.find((j) => j.id === id);
    if (job && !isJobSelectable(job)) return;
    setSelectedJobIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Already-invoiced jobs are history: hidden unless asked for, and never counted as work.
  const [showInvoiced, setShowInvoiced] = useState(false);
  const billableJobs = useMemo(() => jobs.filter((j) => !j.readiness?.alreadyInvoiced), [jobs]);
  const invoicedCount = jobs.length - billableJobs.length;
  const visibleJobs = showInvoiced ? jobs : billableJobs;
  const selectableJobs = visibleJobs.filter(isJobSelectable);

  const toggleAll = () => {
    if (selectedJobIds.size === selectableJobs.length && selectableJobs.length > 0) {
      setSelectedJobIds(new Set());
    } else {
      setSelectedJobIds(new Set(selectableJobs.map((j) => j.id)));
    }
  };

  // Reset selection when client changes
  const handleClientChange = (id: string | null) => {
    opts.onClientChange?.(id);
    setReinvoice(null);
    setSelectedClientId(id);
    setSelectedJobIds(new Set());
    setExpenseOverrides(new Map());
    setClientRef("");
    setCreatedInvoice(null);
  };

  const handleReinvoice = async (inv: InvoiceRecord) => {
    if (!inv.client_id || !allClients?.some((c) => c.id === inv.client_id)) {
      toast({
        title: "Pick the client first",
        description: `${inv.invoice_number} is not linked to an active client profile. Select the client below and tick the jobs.`,
        variant: "destructive",
      });
      return;
    }
    try {
      const jobIds = await getInvoiceJobIds(inv.id);
      if (jobIds.length === 0) {
        toast({ title: "No jobs on this invoice", description: `${inv.invoice_number} has no job lines to re-invoice.`, variant: "destructive" });
        return;
      }
      handleClientChange(inv.client_id);
      setReinvoice({ clientId: inv.client_id, jobIds, invoiceNumber: inv.invoice_number });
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      toast({ title: "Could not start re-invoice", description: (e as Error).message, variant: "destructive" });
    }
  };

  const createDisabled =
    createInvoice.isPending ||
    selectedJobs.length === 0 ||
    unpricedSelected.length > 0 ||
    // Expenses that couldn't be read are unknown, not none: they would be left off.
    expensesLoading || expensesQuery.isError || !billableExpenses ||
    settingsLoading ||
    !settings;

  // Create invoice handler
  const handleCreateInvoice = async (opts?: { thenEmail?: boolean }) => {
    if (!selectedClient || selectedJobs.length === 0 || !settings) return;
    if (unpricedSelected.length > 0 || expensesQuery.isError || !billableExpenses) return;
    if (isSelfBilled(selectedClient)) return; // they invoice themselves: record theirs instead
    if (poMissing) {
      toast({
        title: "PO / reference required",
        description: `${selectedClient.company || selectedClient.name} needs a PO or reference on every invoice.`,
        variant: "destructive",
      });
      return;
    }

    try {
      const result = await createInvoice.mutateAsync({
        client: selectedClient,
        jobs: selectedJobs,
        expenses: selectedExpenses,
        vatRegistered,
        vatRate,
        // org_id comes from the authoritative source (app_metadata /
        // user_profiles) via useOrgInvoiceSettings, never user_metadata.
        orgId: settings.orgId,
        clientRef,
      });
      const record = draftToRecord({
          invoiceId: result.invoiceId,
          invoiceNumber: result.invoiceNumber,
          orgId: settings.orgId,
          client: selectedClient,
          clientRef: clientRef.trim(),
          issueDate: result.issueDate,
          dueDate: result.dueDate,
          paymentTerms: result.paymentTerms,
          vatRegistered,
          draft: result.draft,
        });
      setCreatedInvoice(record);
      // Build the send pack (invoice, receipts, PODs) now, while the admin reviews, so
      // Send / Mark as sent only has to reuse it.
      startPackInBackground(record, settings.orgId, settings);
      setSelectedJobIds(new Set());
      setExpenseOverrides(new Map());
      setClientRef("");
      const expenseCount = result.draft.expenseLines.length;
      toast({
        title: "Invoice Created",
        description:
          `${result.invoiceNumber} — ${result.jobCount} job${result.jobCount !== 1 ? "s" : ""}` +
          (expenseCount ? ` + ${expenseCount} expense${expenseCount !== 1 ? "s" : ""}` : "") +
          " invoiced." +
          (opts?.thenEmail ? " Confirm the recipient to send it." : ""),
      });
      // "Create & email": straight into the confirm-recipient step for the new draft.
      if (opts?.thenEmail) actions.email(record);
    } catch (err) {
      toast({
        title: "Invoice Creation Failed",
        description: err instanceof Error && err.message ? err.message : "Something went wrong.",
        variant: "destructive",
      });
    }
  };

  // Preview the clean financial invoice; original receipts are in the pack.
  const handlePreviewPdf = async () => {
    if (!selectedClient || selectedJobs.length === 0) return;
    setIsPreviewing(true);
    try {
      const issueDate = todayIso();
      const jobRefs = new Map(selectedJobs.map((j) => [j.id, jobRef(j)]));
      const data: InvoiceData = {
        invoiceNumber: "PREVIEW",
        issueDate,
        dueDate: dueDateFor(issueDate, selectedClient.payment_terms) ?? undefined,
        paymentTerms: paymentTermsLabel(selectedClient.payment_terms),
        clientName: selectedClient.name,
        clientCompany: selectedClient.company || undefined,
        clientEmail: selectedClient.billing_email || selectedClient.email || undefined,
        clientAddress: selectedClient.billing_address || selectedClient.address || undefined,
        clientRef: clientRef.trim() || undefined,
        vatRegistered,
        vatRate: draft.vatRate,
        compactFooter: true,
        headerSubtitle: jobsHeaderSubtitle(
          draft.lineItems.map((l) => l.job_date),
          draft.lineItems.length
        ),
        ...settingsToPdfFields(settings),
        lineItems: draft.lineItems.map((l) => ({
          description: l.description,
          quantity: 1,
          unitPrice: l.amount,
          ...(l.detail ? { detail: l.detail, expenseAmount: l.expense_amount } : {}),
        })),
        expenseSchedule: draft.expenseLines.map((l) => ({
          ref: l.ref,
          date: l.expense_date,
          jobRef: jobRefs.get(l.job_id) ?? "-",
          vehicleReg: selectedJobs.find((j) => j.id === l.job_id)?.vehicle_reg,
          category: l.category,
          supplier: l.supplier ?? undefined,
          net: l.amount_charged,
          vat: l.amount_vat,
          gross: l.amount_gross,
        })),
      };
      downloadBlob(await generateInvoicePdf(data), "invoice_PREVIEW.pdf");
    } catch (err) {
      toast({
        title: "Preview Failed",
        description: err instanceof Error && err.message ? err.message : "Unknown error",
        variant: "destructive",
      });
    } finally {
      setIsPreviewing(false);
    }
  };

  // The success card follows the live row once the list has it (so its
  // status and actions stay correct after emailing / marking as sent).
  const createdRecord = createdInvoice
    ? recentInvoices?.find((i) => i.id === createdInvoice.id) ?? createdInvoice
    : null;
  const createdPack = usePackState(createdRecord?.id);

  return {
    selectedClientId, selectedClient, dateFrom, setDateFrom, dateTo, setDateTo, selectedJobIds,
    setSelectedJobIds, selectedJobs, settings, settingsLoading, vatRegistered, vatRate, clientRef,
    setClientRef, poMissing, createInvoice, isPreviewing, recentInvoices, invoicesLoading, actions, isBusy,
    dialogs, isLoading, eligibleError, fuelNote, expenses, expensesLoading, selectedExpenseIds,
    setExpensesSelected, draft, unpricedSelected, invoiceOverrides, isOverridden, selfBilled,
    isJobSelectable, toggleJob, toggleAll, showInvoiced, setShowInvoiced, billableJobs, invoicedCount,
    visibleJobs, selectableJobs, handleClientChange, handleReinvoice, createDisabled, handleCreateInvoice,
    handlePreviewPdf, createdRecord, createdPack,
    // The reads themselves, for a page that says what failed and offers to try again.
    clientsQuery, invoicesQuery, settingsQuery, jobsQuery, expensesQuery,
  };
}

export type InvoicePrep = ReturnType<typeof useInvoicePrep>;
