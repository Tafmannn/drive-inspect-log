/** One invoice written by hand, usually for one job: the form, its first figures, and saving it as a draft. */
import { useState, useEffect, useRef } from "react";
import { toast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { withPricingOne } from "@/lib/jobPricingApi";
import { getOrgId } from "@/lib/orgHelper";
import { downloadInvoicePdf, type InvoiceLineItem, type InvoiceData } from "@/lib/invoicePdf";
import { findAlreadyInvoicedJobs, isAlreadyInvoicedError } from "@/features/invoicing/api/createInvoice";
import { JOB_STATUS } from "@/lib/statusConfig";
import { getCurrentAbortsForJobs } from "@/features/abort/api/abortApi";
import { abortInvoiceDescription } from "@/features/abort/lib/abortRules";
import { useOrgInvoiceSettings } from "@/features/invoicing/hooks/useInvoiceSettings";
import { settingsToPdfFields } from "@/features/invoicing/api/invoiceDocument";
import { dueDateFor, invoiceGaps } from "@/features/invoicing/lib/invoiceMath";
import { isSelfBilled } from "@/lib/billingMethod";
import { FUEL_CATEGORY, normaliseFuelPolicy } from "@/lib/fuelPolicy";
import type { Client } from "@/lib/clientApi";
import type { Job } from "@/lib/types";

/** The address box is a single line, which would run a multi-line address together. */
const oneLine = (address: string) => address.split(/\r?\n/).map((l) => l.trim().replace(/,$/, "")).filter(Boolean).join(", ");

/** Who pays: the job's client, with their billing details. Never whoever took the delivery. */
export function billTo(job: Job, client: Client | null) {
  return client
    ? { name: client.name, company: client.company ?? "", email: client.billing_email || client.email || "", address: oneLine(client.billing_address || client.address || "") }
    : { name: job.client_name || job.client_company || "", company: job.client_company || "", email: job.client_email || "", address: "" };
}
const PAYMENT_TERMS = ["Due on Receipt", "Net 7", "Net 14", "Net 30", "Net 60"];

function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

// Allocates the next invoice number atomically via the DB RPC (per-org
// counter under a row lock), replacing the old read-max-then-add-one
// approach that raced under concurrency and produced duplicate numbers.
async function getNextInvoiceNumber(orgId: string): Promise<string> {
  const { data, error } = await supabase.rpc("allocate_invoice_number", {
    p_org_id: orgId,
  });
  if (error || !data) {
    throw new Error(error?.message ?? "Failed to allocate an invoice number");
  }
  return data as string;
}

export function useSingleInvoice(jobId: string | undefined) {
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [job, setJob] = useState<Job | null>(null);

  const [clientId, setClientId] = useState<string | null>(null);
  // The job's client sets the same rules here as on their own invoice page.
  const [billedClient, setBilledClient] = useState<Client | null>(null);
  const [clientRef, setClientRef] = useState("");
  const [fuelLeftOff, setFuelLeftOff] = useState(false);
  const selfBilled = isSelfBilled(billedClient);
  const poRequired = !!billedClient?.po_required && !selfBilled;

  const [invoiceNumber, setInvoiceNumber] = useState("");
  const reservedNumber = useRef<string | null>(null);
  const saveInFlight = useRef(false);
  const [savedInvoice, setSavedInvoice] = useState<InvoiceData | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [issueDate, setIssueDate] = useState(formatDate(new Date()));
  const [dueDate, setDueDate] = useState(formatDate(addDays(new Date(), 30)));
  const [paymentTerms, setPaymentTerms] = useState("Net 30");
  // VAT follows the business-level switch (organisations.vat_registered):
  // while it is off the rate is forced to 0 and no VAT line is shown.
  const { data: invoiceSettings } = useOrgInvoiceSettings();
  const vatRegistered = invoiceSettings?.vatRegistered === true;
  const [chosenVatRate, setVatRate] = useState(20);
  const vatRate = vatRegistered ? chosenVatRate : 0;
  const [clientName, setClientName] = useState("");
  const [clientCompany, setClientCompany] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  const [clientAddress, setClientAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [lineItems, setLineItems] = useState<(InvoiceLineItem & { id: string })[]>([
    { id: crypto.randomUUID(), description: "", quantity: 1, unitPrice: 0 },
  ]);

  useEffect(() => {
    void (async () => {
      setLoading(true);
      try {
        if (jobId) {
          const { data: jobData, error: jobError } = await supabase.from("jobs").select("*").eq("id", jobId).single();
          if (jobError || !jobData) throw jobError ?? new Error("Job not found");
          if (jobData) {
            if (jobData.status === JOB_STATUS.CANCELLED) {
              setJob(jobData as Job);
              setLoadError(true);
              setLineItems([]);
              return;
            }
            const j = await withPricingOne(jobData as Job);
            setJob(j);
            const linked = (j as { client_id?: string | null }).client_id ?? null;
            let client: Client | null = null;
            if (linked) {
              const { data, error } = await supabase.from("clients").select("*").eq("id", linked).single();
              if (error || !data) throw error ?? new Error("Client not found");
              client = data as Client;
              const terms = client.payment_terms?.trim();
              if (terms) {
                setPaymentTerms(PAYMENT_TERMS.find((t) => t.toLowerCase() === terms.toLowerCase()) ?? terms);
                setDueDate(dueDateFor(formatDate(new Date()), terms) ?? "");
              }
            }
            setClientId(linked);
            setBilledClient(client);
            const who = billTo(j, client);
            setClientName(who.name);
            setClientCompany(who.company);
            setClientEmail(who.email);
            setClientAddress(who.address);
            let desc = `Vehicle transportation - ${j.vehicle_reg} (${j.vehicle_make} ${j.vehicle_model}) - ${j.pickup_city || "-"} to ${j.delivery_city || "-"}`;
            let price = Number(j.admin_rate || j.total_price || 0);
            if (j.status === JOB_STATUS.ABORTED) {
              // An aborted job is billed at its APPROVED Abort fee only, never the
              // original price. The database refuses anything else on save.
              const abort = (await getCurrentAbortsForJobs([j.id])).get(j.id);
              const fee = abort?.finance_status === "approved" ? Number(abort.approved_amount ?? 0) : 0;
              desc = abortInvoiceDescription(j);
              price = fee;
              if (!(fee > 0)) {
                toast({
                  title: "Abort fee not approved",
                  description: "Approve the Abort fee on the job before invoicing it.",
                  variant: "destructive",
                });
              }
            }
            setLineItems([{ id: crypto.randomUUID(), description: desc, quantity: 1, unitPrice: price }]);

            const { data: expenses, error: expensesError } = await supabase
              .from("expenses")
              .select("*")
              .eq("job_id", jobId)
              .eq("is_hidden", false)
              .eq("billable_on_pod", true);

            if (expensesError) throw expensesError;
            // Fuel that's already in the client's price is never charged a second time.
            const fuelIncluded = normaliseFuelPolicy(client?.fuel_policy) === "included";
            const charged = (expenses ?? []).filter((e) => !(fuelIncluded && e.category === FUEL_CATEGORY));
            setFuelLeftOff(charged.length < (expenses ?? []).length);
            if (charged.length) {
              const expItems = charged.map(e => ({
                id: crypto.randomUUID(),
                description: `${e.category}${e.label ? ` – ${e.label}` : ""}`,
                quantity: 1,
                unitPrice: Number(e.amount),
              }));
              setLineItems(prev => [...prev, ...expItems]);
            }
          }
        }
      } catch (e) {
        setLoadError(true);
        toast({ title: "Failed to load", description: String(e), variant: "destructive" });
      } finally {
        setLoading(false);
      }
    })();
  }, [jobId]);

  const handleLineItemChange = (id: string, field: keyof InvoiceLineItem, value: string | number) => {
    setLineItems(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item));
  };

  const addLineItem = () => {
    setLineItems(prev => [...prev, { id: crypto.randomUUID(), description: "", quantity: 1, unitPrice: 0 }]);
  };

  const removeLineItem = (id: string) => {
    setLineItems(prev => prev.filter(item => item.id !== id));
  };

  const buildInvoiceData = (): InvoiceData => ({
    invoiceNumber, issueDate,
    dueDate: dueDate || undefined,
    paymentTerms, vatRate, vatRegistered, clientName,
    ...settingsToPdfFields(invoiceSettings),
    clientCompany: clientCompany || undefined,
    clientEmail: clientEmail || undefined,
    clientAddress: clientAddress || undefined,
    clientRef: clientRef.trim() || undefined,
    lineItems: lineItems.map(({ id: _id, ...rest }) => rest),
    notes: notes || undefined,
    jobRef: job?.external_job_number || undefined,
    vehicleReg: job?.vehicle_reg || undefined,
    route: job ? `${job.pickup_city || "-"} to ${job.delivery_city || "-"}` : undefined,
  });

  const handleGeneratePdf = async () => {
    if (!clientName.trim()) {
      toast({ title: "Client name is required", variant: "destructive" });
      return;
    }
    if (!savedInvoice) return;
    setGenerating(true);
    try {
      await downloadInvoicePdf(savedInvoice);
      toast({ title: "Invoice downloaded ✓" });
    } catch (e) {
      toast({ title: "Failed to generate PDF", description: String(e), variant: "destructive" });
    } finally {
      setGenerating(false);
    }
  };

  const gaps = selfBilled
    ? ["This client sends you their own invoice, so record theirs instead"]
    : [...invoiceGaps(clientName, lineItems), ...(poRequired && !clientRef.trim() ? ["Add their PO or reference, which they need on every invoice"] : [])];

  const handleSave = async () => {
    if (saveInFlight.current || savedInvoice || loading || loadError) return;
    if (!clientName.trim()) {
      toast({ title: "Client name is required", variant: "destructive" });
      return;
    }
    // A line with no price is unknown, never free.
    if (gaps.length) {
      toast({ title: "Not ready to save yet", description: `${gaps.join(". ")}.`, variant: "destructive" });
      return;
    }
    saveInFlight.current = true;
    setSaving(true);
    try {
      // WORKFLOW-008: this single-job flow writes invoices.job_id directly
      // and never creates an invoice_items row, so the multi-job prep
      // screen's own duplicate check couldn't see it (and vice versa).
      // Re-check both storage locations right before saving.
      if (jobId) {
        const alreadyInvoiced = await findAlreadyInvoicedJobs([jobId]);
        if (alreadyInvoiced.has(jobId)) {
          toast({
            title: "Already invoiced",
            description: "This job already has an invoice. Check the client's invoice history before creating another.",
            variant: "destructive",
          });
          setSaving(false);
          return;
        }
      }

      const orgId = await getOrgId();
      const number = reservedNumber.current ?? await getNextInvoiceNumber(orgId);
      reservedNumber.current = number;
      setInvoiceNumber(number);
      const inv = { ...buildInvoiceData(), invoiceNumber: number };
      const subtotal = inv.lineItems.reduce((s, i) => s + i.quantity * i.unitPrice, 0);
      const vat = subtotal * (vatRate / 100);
      const total = subtotal + vat;

      const { error } = await supabase.from("invoices").insert({
        org_id: orgId,
        job_id: jobId || null,
        client_id: clientId,
        invoice_number: inv.invoiceNumber,
        client_name: inv.clientName,
        client_email: inv.clientEmail || null,
        client_company: inv.clientCompany || null,
        client_address: inv.clientAddress || null,
        client_ref: inv.clientRef ?? null,
        issue_date: inv.issueDate,
        due_date: inv.dueDate || null,
        payment_terms: inv.paymentTerms || "Net 30",
        line_items: inv.lineItems.map(item => ({ ...item })),
        subtotal, vat_rate: vatRate, vat_amount: vat, total,
        vat_registered: vatRegistered,
        notes: inv.notes || null,
        status: "draft",
      });

      if (isAlreadyInvoicedError(error)) {
        toast({ title: "Already invoiced", description: "This job was just invoiced elsewhere. Nothing was saved.", variant: "destructive" });
        return;
      }
      if (error && /ABORT_NOT_APPROVED|ABORT_AMOUNT_EXCEEDED/.test(error.message ?? "")) {
        toast({
          title: "Abort fee not approved",
          description: "This aborted job can only be invoiced for its approved Abort fee (plus its own expenses).",
          variant: "destructive",
        });
        return;
      }
      if (error) throw error;
      setSavedInvoice(inv);
      toast({ title: "Invoice saved", description: `${inv.invoiceNumber} saved as draft`, variant: "success" });
    } catch (e) {
      toast({ title: "Save failed", description: String(e), variant: "destructive" });
    } finally {
      saveInFlight.current = false;
      setSaving(false);
    }
  };

  return {
    gaps, clientId, selfBilled, poRequired, clientRef, setClientRef, fuelLeftOff,
    loading, generating, saving, job, invoiceNumber, savedInvoice, loadError, invoiceSettings, vatRegistered, vatRate, setVatRate,
    issueDate, setIssueDate, dueDate, setDueDate, paymentTerms, setPaymentTerms,
    clientName, setClientName, clientCompany, setClientCompany, clientEmail, setClientEmail, clientAddress, setClientAddress,
    notes, setNotes, lineItems, handleLineItemChange, addLineItem, removeLineItem, handleGeneratePdf, handleSave,
  };
}
