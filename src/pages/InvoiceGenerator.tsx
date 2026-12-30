import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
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
import type { InvoiceLineItem } from "@/lib/invoicePdf";
import { useSingleInvoice } from "@/features/invoicing/hooks/useSingleInvoice";
import {
  Loader2, Plus, Trash2, FileDown, ReceiptPoundSterling as Receipt,
  Building2, User, Calendar, CreditCard
} from "lucide-react";
import { InlineError } from "@/components/ui-kit/InlineError";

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
  const {
    gaps, clientId, selfBilled, poRequired, clientRef, setClientRef, fuelLeftOff, loading, generating, saving, job, invoiceNumber, savedInvoice, loadError, vatRegistered, vatRate, setVatRate,
    issueDate, setIssueDate, dueDate, setDueDate, paymentTerms, setPaymentTerms,
    clientName, setClientName, clientCompany, setClientCompany, clientEmail, setClientEmail, clientAddress, setClientAddress,
    notes, setNotes, lineItems, handleLineItemChange, addLineItem, removeLineItem, handleGeneratePdf, handleSave,
  } = useSingleInvoice(jobId);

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

          {loadError && <InlineError>{job?.status === "cancelled" ? "This job was cancelled. Customer charge £0. No invoice can be created." : "Invoice data could not be loaded. Go back and retry before saving."}</InlineError>}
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
                    {!["Due on Receipt", "Net 7", "Net 14", "Net 30", "Net 60"].includes(paymentTerms) && <SelectItem value={paymentTerms}>{paymentTerms}</SelectItem>}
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
              {job && !clientId && !loadError && (
                <p className="text-xs text-muted-foreground">This job isn't linked to a client, so check who should pay. The invoice won't show on a client's account.</p>
              )}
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
              {poRequired && (
                <div>
                  <Label htmlFor="single-invoice-ref" className="text-xs text-muted-foreground">Client PO / reference *</Label>
                  <Input id="single-invoice-ref" value={clientRef} onChange={e => setClientRef(e.target.value)} placeholder="e.g. PO-4500123" maxLength={60} className="mt-1 min-h-[40px]" />
                </div>
              )}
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
              {fuelLeftOff && !selfBilled && <p className="text-xs text-muted-foreground">Fuel is left off, because it's included in this client's price.</p>}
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
          {!savedInvoice && !loadError && gaps.length > 0 && (
            <output className="block text-sm text-muted-foreground">{selfBilled ? "" : "Before saving: "}{gaps.join(". ")}.{selfBilled && clientId && <> <Link to={`/control/invoice-prep?clientId=${clientId}`} className="font-medium text-primary underline">Record their invoice</Link></>}</output>
          )}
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
