import { useState, useEffect, useRef } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { resolveBackTarget } from "@/lib/navigationUtils";
import { useAuth } from "@/context/AuthContext";
import { AppHeader } from "@/components/AppHeader";
import { FormSkeleton } from "@/components/skeletons";
import { BottomNav } from "@/components/BottomNav";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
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
import {
  Loader2, Plus, Trash2, FileDown, ReceiptPoundSterling as Receipt,
  Building2, User, Calendar, CreditCard
} from "lucide-react";
import type { Job } from "@/lib/types";
import { InlineError } from "@/components/ui-kit/InlineError";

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
  const { data, error } = await (supabase as any).rpc("allocate_invoice_number", {
    p_org_id: orgId,
  });
  if (error || !data) {
    throw new Error(error?.message ?? "Failed to allocate an invoice number");
  }
  return data as string;
}

interface LineItemRowProps {
  item: InvoiceLineItem & { id: string };
  onChange: (id: string, field: keyof InvoiceLineItem, value: string | number) => void;
  onRemove: (id: string) => void;
  isOnly: boolean;
}

function LineItemRow({ item, onChange, onRemove, isOnly }: LineItemRowProps) {
  const lineTotal = item.quantity * item.unitPrice;
  return (
    <div className="grid grid-cols-12 gap-2 items-center">
      <div className="col-span-5">
        <Input
          placeholder="Description"
          value={item.description}
          onChange={e => onChange(item.id, "description", e.target.value)}
          className="min-h-[40px] text-sm"
        />
      </div>
      <div className="col-span-2">
        <Input
          type="number" inputMode="numeric" min={1} placeholder="Qty"
          value={item.quantity}
          onChange={e => onChange(item.id, "quantity", parseFloat(e.target.value) || 1)}
          className="min-h-[40px] text-sm text-center"
        />
      </div>
      <div className="col-span-2">
        <div className="relative">
          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">£</span>
          <Input
            type="number" inputMode="decimal" min={0} step={0.01} placeholder="0.00"
            value={item.unitPrice}
            onChange={e => onChange(item.id, "unitPrice", parseFloat(e.target.value) || 0)}
            className="min-h-[40px] text-sm pl-6"
          />
        </div>
      </div>
      <div className="col-span-2 text-sm font-semibold text-right pr-1">
        £{lineTotal.toFixed(2)}
      </div>
      <div className="col-span-1 flex justify-end">
        <Button
          size="icon" variant="ghost"
          className="h-9 w-9 text-destructive hover:text-destructive"
          onClick={() => onRemove(item.id)}
          disabled={isOnly}
          aria-label="Remove line item"
        >
          <Trash2 className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}

function InvoiceSummary({ items, vatRate, vatRegistered }: { items: InvoiceLineItem[]; vatRate: number; vatRegistered: boolean }) {
  const subtotal = items.reduce((s, i) => s + i.quantity * i.unitPrice, 0);
  const vatAmount = subtotal * (vatRate / 100);
  const total = subtotal + vatAmount;
  return (
    <div className="space-y-1.5 text-sm">
      <div className="flex justify-between text-muted-foreground">
        <span>Subtotal</span><span>£{subtotal.toFixed(2)}</span>
      </div>
      {vatRegistered ? (
        <div className="flex justify-between text-muted-foreground">
          <span>VAT ({vatRate}%)</span><span>£{vatAmount.toFixed(2)}</span>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Not VAT registered — no VAT charged.</p>
      )}
      <Separator />
      <div className="flex justify-between font-bold text-base">
        <span>Total Due</span><span>£{total.toFixed(2)}</span>
      </div>
    </div>
  );
}

export function InvoiceGenerator() {
  const navigate = useNavigate();
  const { jobId: routeJobId } = useParams<{ jobId?: string }>();
  const [searchParams] = useSearchParams();
  const jobId = routeJobId || searchParams.get("jobId") || undefined;
  const backTarget = resolveBackTarget(searchParams, jobId ? `/jobs/${jobId}` : "/admin");
  const { isAdmin, isSuperAdmin } = useAuth();
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [job, setJob] = useState<Job | null>(null);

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
            const j = await withPricingOne(jobData as Job);
            setJob(j);
            setClientName(j.delivery_contact_name || j.client_name || "");
            setClientCompany(j.delivery_company || j.client_company || "");
            setClientEmail(j.client_email || "");
            setClientAddress(`${j.delivery_address_line1}, ${j.delivery_city} ${j.delivery_postcode}`);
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
            if (expenses?.length) {
              const expItems = expenses.map(e => ({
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

  const handleSave = async () => {
    if (saveInFlight.current || savedInvoice || loading || loadError) return;
    if (!clientName.trim()) {
      toast({ title: "Client name is required", variant: "destructive" });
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
        invoice_number: inv.invoiceNumber,
        client_name: inv.clientName,
        client_email: inv.clientEmail || null,
        client_company: inv.clientCompany || null,
        client_address: inv.clientAddress || null,
        issue_date: inv.issueDate,
        due_date: inv.dueDate || null,
        payment_terms: inv.paymentTerms || "Net 30",
        line_items: inv.lineItems as any,
        subtotal, vat_rate: vatRate, vat_amount: vat, total,
        vat_registered: vatRegistered,
        notes: inv.notes || null,
        status: "draft",
      } as any);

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

  if (!isAdmin && !isSuperAdmin) {
    return (
      <div className="min-h-screen bg-background pb-20">
        <AppHeader title="Invoice Generator" showBack onBack={() => navigate(backTarget)} />
        <div className="flex items-center justify-center h-64">
          <p className="text-muted-foreground">Admin access required.</p>
        </div>
        <BottomNav />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-muted pb-24">
      <AppHeader title="Invoice Generator" showBack onBack={() => navigate(backTarget)}>
        <div className="flex gap-1">
          <Button size="sm" className="min-h-11" variant="outline" onClick={handleSave} disabled={saving || generating || loading || loadError || !!savedInvoice}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Save Draft"}
          </Button>
          <Button size="sm" className="min-h-11" onClick={handleGeneratePdf} disabled={generating || saving || !savedInvoice}>
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <><FileDown className="w-4 h-4 mr-1" />PDF</>}
          </Button>
        </div>
      </AppHeader>

      {loading ? (
        <div className="max-w-3xl mx-auto">
          <FormSkeleton fields={5} />
        </div>
      ) : (
        <div className="max-w-3xl mx-auto px-4 py-6 space-y-4">
          {job && (
            <Card className="border-primary/20 bg-primary/5">
              <CardContent className="p-3 flex items-center gap-2 text-sm">
                <Receipt className="w-4 h-4 text-primary shrink-0" />
                <span className="text-muted-foreground">Generating invoice for job</span>
                <Badge variant="secondary">{job.external_job_number || job.id.slice(0, 8)}</Badge>
                <span className="font-medium">{job.vehicle_reg}</span>
              </CardContent>
            </Card>
          )}

          {loadError && <InlineError>Invoice data could not be loaded. Go back and retry before saving.</InlineError>}
          {savedInvoice && <output className="block text-sm text-muted-foreground">Draft saved. Download the saved PDF below.</output>}
          <fieldset disabled={!!savedInvoice || saving || loadError} className="space-y-4 min-w-0">
          <Card>
            <CardHeader className="pb-2 pt-4 px-4">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Calendar className="w-4 h-4 text-muted-foreground" />Invoice Details
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4 grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs text-muted-foreground">Invoice Number</Label>
                <Input value={invoiceNumber} readOnly placeholder="Assigned on save" className="mt-1 min-h-[40px] font-mono text-sm" />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">VAT Rate</Label>
                {vatRegistered ? (
                  <Select value={String(vatRate)} onValueChange={v => setVatRate(Number(v))}>
                    <SelectTrigger className="mt-1 min-h-[40px]"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="0">0% (Zero-rated)</SelectItem>
                      <SelectItem value="5">5% (Reduced)</SelectItem>
                      <SelectItem value="20">20% (Standard)</SelectItem>
                    </SelectContent>
                  </Select>
                ) : (
                  <p className="mt-1 flex min-h-[40px] items-center rounded-md border border-input bg-muted/40 px-3 text-xs text-muted-foreground">
                    Not VAT registered
                  </p>
                )}
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">Issue Date</Label>
                <Input type="date" value={issueDate} onChange={e => setIssueDate(e.target.value)} className="mt-1 min-h-[40px]" />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">Due Date</Label>
                <Input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} className="mt-1 min-h-[40px]" />
              </div>
              <div className="col-span-2">
                <Label className="text-xs text-muted-foreground">Payment Terms</Label>
                <Select value={paymentTerms} onValueChange={setPaymentTerms}>
                  <SelectTrigger className="mt-1 min-h-[40px]"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Due on Receipt">Due on Receipt</SelectItem>
                    <SelectItem value="Net 7">Net 7</SelectItem>
                    <SelectItem value="Net 14">Net 14</SelectItem>
                    <SelectItem value="Net 30">Net 30</SelectItem>
                    <SelectItem value="Net 60">Net 60</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2 pt-4 px-4">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <User className="w-4 h-4 text-muted-foreground" />Bill To
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs text-muted-foreground">Client Name *</Label>
                  <Input value={clientName} onChange={e => setClientName(e.target.value)} placeholder="Full name" className="mt-1 min-h-[40px]" />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground">Company</Label>
                  <Input value={clientCompany} onChange={e => setClientCompany(e.target.value)} placeholder="Company name" className="mt-1 min-h-[40px]" />
                </div>
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">Email</Label>
                <Input type="email" value={clientEmail} onChange={e => setClientEmail(e.target.value)} placeholder="client@example.com" className="mt-1 min-h-[40px]" />
              </div>
              <div>
                <Label className="text-xs text-muted-foreground">Address</Label>
                <Input value={clientAddress} onChange={e => setClientAddress(e.target.value)} placeholder="Street, City, Postcode" className="mt-1 min-h-[40px]" />
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2 pt-4 px-4">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-muted-foreground" />Line Items
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4 space-y-3">
              <div className="grid grid-cols-12 gap-2 text-xs text-muted-foreground font-medium px-0.5">
                <div className="col-span-5">Description</div>
                <div className="col-span-2 text-center">Qty</div>
                <div className="col-span-2">Unit Price</div>
                <div className="col-span-2 text-right">Total</div>
                <div className="col-span-1" />
              </div>
              <Separator />
              {lineItems.map(item => (
                <LineItemRow
                  key={item.id} item={item}
                  onChange={handleLineItemChange}
                  onRemove={removeLineItem}
                  isOnly={lineItems.length === 1}
                />
              ))}
              <Button variant="outline" size="sm" className="w-full" onClick={addLineItem}>
                <Plus className="w-4 h-4 mr-1.5" />Add Line Item
              </Button>
              <Separator />
              <InvoiceSummary items={lineItems} vatRate={vatRate} vatRegistered={vatRegistered} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2 pt-4 px-4">
              <CardTitle className="text-sm font-semibold">Notes / Terms</CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              <Textarea
                placeholder="Additional notes, special terms, or messages to the client..."
                value={notes} onChange={e => setNotes(e.target.value)}
                rows={3} className="resize-none text-sm"
              />
            </CardContent>
          </Card>

          </fieldset>
          <div className="flex gap-3">
            <Button variant="outline" className="flex-1 min-h-[48px]" onClick={handleSave} disabled={saving || generating || loading || loadError || !!savedInvoice}>
              {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
              Save Draft
            </Button>
            <Button className="flex-1 min-h-[48px]" onClick={handleGeneratePdf} disabled={generating || saving || !savedInvoice}>
              {generating ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <FileDown className="w-4 h-4 mr-2" />}
              Download PDF
            </Button>
          </div>
        </div>
      )}
      <BottomNav />
    </div>
  );
}
