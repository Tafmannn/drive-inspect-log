/** Adds a client with what their first invoice needs. The rest of their details can follow. */
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmailTypoHint } from "@/components/EmailTypoHint";
import { toast } from "@/hooks/use-toast";
import { useClients, useCreateClient } from "@/hooks/useClients";
import { findSimilarClients } from "@/lib/clientNames";
import { DEFAULT_FUEL_POLICY } from "@/lib/fuelPolicy";
import type { Client, ClientInsert } from "@/lib/clientApi";
import { ChoiceField, Field } from "../admin/fields";
import { listText } from "../platform/when";
import { looksLikeEmail } from "./clientWords";
import { CLIENT_TYPES, clientName, TERMS } from "./clients";

const BLANK = { company: "", billing_email: "", client_type: "", payment_terms: "" };

function Form({ company, onDone, onCreated }: { company: string; onDone: () => void; onCreated?: (client: Client) => void }) {
  const navigate = useNavigate();
  const create = useCreateClient();
  const { data: others } = useClients({ includeArchived: true });
  const [form, setForm] = useState({ ...BLANK, company });
  const put = (key: keyof typeof BLANK) => (v: string) => setForm((f) => ({ ...f, [key]: v }));
  const similar = findSimilarClients(form.company.trim(), others ?? []).slice(0, 3);
  const ready = !!form.company.trim() && looksLikeEmail(form.billing_email) && !!form.client_type;
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || create.isPending) return;
    try {
      const made = await create.mutateAsync({
        name: form.company.trim(), company: form.company.trim(), billing_email: form.billing_email.trim(), client_type: form.client_type, payment_terms: form.payment_terms || null,
        email: null, phone: null, address: null, notes: null, po_required: false, fuel_policy: DEFAULT_FUEL_POLICY, is_active: true,
      } as ClientInsert);
      toast({ title: "Client added", variant: "success" });
      onDone();
      if (onCreated) onCreated(made); else navigate(`/control/clients/${made.id}/complete?created=1`);
    } catch (err) {
      toast({ title: "The client wasn't added", description: (err as Error).message, variant: "destructive" });
    }
  };
  return (
    <form className="space-y-4" onSubmit={(e) => void save(e)}>
      <DialogHeader>
        <DialogTitle>New client</DialogTitle>
        <DialogDescription>This is enough to start. {onCreated ? "You can fill in the rest from their page later." : "Their address, rates and contacts come next."}</DialogDescription>
      </DialogHeader>
      <div className="space-y-3">
        <div>
          <Field label="Company" value={form.company} onChange={put("company")} required />
          {similar.length > 0 && <p role="status" className="mt-1.5 text-xs text-warning">This looks like {listText(similar.map((c) => clientName(c)))}{similar.some((c) => c.is_active === false) ? ", which may be archived" : ""}. Two records for one client split their jobs, and only one half shows when you invoice them.</p>}
        </div>
        <div><Field label="Email for invoices" type="email" value={form.billing_email} onChange={put("billing_email")} required /><EmailTypoHint value={form.billing_email} onAccept={put("billing_email")} /></div>
        <div className="grid grid-cols-2 gap-3">
          <ChoiceField label="Type of client (needed)" value={form.client_type} onChange={put("client_type")} options={[["", "Choose one"], ...CLIENT_TYPES]} />
          <ChoiceField label="Payment terms" value={form.payment_terms} onChange={put("payment_terms")} options={[["", "Not set"], ...TERMS]} />
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={create.isPending}>Cancel</Button>
        <Button type="submit" disabled={!ready || create.isPending}>{create.isPending ? "Adding" : "Add client"}</Button>
      </DialogFooter>
    </form>
  );
}

export function NewClient({ open, onOpenChange, company = "", onCreated }: { open: boolean; onOpenChange: (open: boolean) => void; company?: string; onCreated?: (client: Client) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">{open && <Form company={company} onDone={() => onOpenChange(false)} onCreated={onCreated} />}</DialogContent>
    </Dialog>
  );
}
