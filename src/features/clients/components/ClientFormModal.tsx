import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmailTypoHint } from "@/components/EmailTypoHint";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "@/hooks/use-toast";
import { useClients, useCreateClient, useUpdateClient } from "@/hooks/useClients";
import { findSimilarClients } from "@/lib/clientNames";
import {
  BILLING_METHODS, BILLING_METHOD_HELP, BILLING_METHOD_LABEL, DEFAULT_BILLING_METHOD,
  normaliseBillingMethod, type BillingMethod,
} from "@/lib/billingMethod";
import {
  type Client,
  type ClientRateCardRow,
  getClientRateCardRow,
  upsertClientRateCard,
} from "@/lib/clientApi";
import { useAuth } from "@/context/AuthContext";
import {
  DEFAULT_FUEL_POLICY, FUEL_POLICIES, FUEL_POLICY_HELP, FUEL_POLICY_LABEL,
  normaliseFuelPolicy, type FuelPolicy,
} from "@/lib/fuelPolicy";
import { Loader2, Tag } from "lucide-react";
import { InlineError } from "@/components/ui-kit/InlineError";
import {
  SectionCard,
  SectionHeader,
  StatusPill,
  AdvisoryNote,
} from "@/components/ui-kit";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  client?: Client | null;
  /** Prefills the company when creating. */
  initialCompany?: string;
  /**
   * Inline use (job form, job-linking screen): called with the new client
   * instead of navigating to its onboarding wizard.
   */
  onCreated?: (client: Client) => void;
}

const NO_RATES = {
  rate_card_active: false, rate_per_mile: "", minimum_charge: "", agreed_price: "", waiting_rate_per_hour: "", rate_card_notes: "",
};
type RateFields = typeof NO_RATES;
const RATE_KEYS = Object.keys(NO_RATES) as (keyof RateFields)[];
const text = (n: number | null | undefined) => (n == null ? "" : String(n));

function rateFields(rc: ClientRateCardRow | null): RateFields {
  return {
    rate_card_active: !!rc?.rate_card_active,
    rate_per_mile: text(rc?.rate_per_mile),
    minimum_charge: text(rc?.minimum_charge),
    agreed_price: text(rc?.agreed_price),
    waiting_rate_per_hour: text(rc?.waiting_rate_per_hour),
    rate_card_notes: rc?.rate_card_notes ?? "",
  };
}

function clientSaveError(err: unknown) {
  if (!err || typeof err !== "object" || !("message" in err) || typeof err.message !== "string") {
    return "Unable to save client.";
  }
  const message = err.message;
  return /billing_method/.test(message)
    ? "Self-billing isn't switched on in the database yet. Save without it for now, or ask for the database update to be released."
    : message;
}

export function ClientFormModal({ open, onOpenChange, client, initialCompany, onCreated }: Props) {
  const isEdit = !!client;
  const navigate = useNavigate();
  const createMutation = useCreateClient();
  const updateMutation = useUpdateClient();
  const { isAdmin, isSuperAdmin } = useAuth();
  const canEditRateCard = isAdmin || isSuperAdmin;
  const { data: existingClients } = useClients({ includeArchived: true });

  const [form, setForm] = useState({
    name: "",
    company: "",
    billing_email: "",
    client_type: "",
    email: "",
    phone: "",
    address: "",
    notes: "",
    payment_terms: "",
    po_required: false,
    fuel_policy: DEFAULT_FUEL_POLICY as FuelPolicy,
    billing_method: DEFAULT_BILLING_METHOD as BillingMethod,
    rate_card_active: false,
    rate_per_mile: "",
    minimum_charge: "",
    agreed_price: "",
    waiting_rate_per_hour: "",
    rate_card_notes: "",
  });

  // The saved rates load separately. Until they have, they can't be changed or saved,
  // so blanks (or the last client's rates) never replace them.
  const [rates, setRates] = useState<"loading" | "ready" | "failed">("ready");
  const [savedRates, setSavedRates] = useState<RateFields>(NO_RATES);
  const [ratesAttempt, setRatesAttempt] = useState(0);

  useEffect(() => {
    if (client) {
      setForm((f) => ({
        ...f,
        name: client.name,
        company: client.company ?? "",
        billing_email: client.billing_email ?? "",
        client_type: client.client_type ?? "",
        email: client.email ?? "",
        phone: client.phone ?? "",
        address: client.address ?? "",
        notes: client.notes ?? "",
        payment_terms: client.payment_terms ?? "",
        po_required: client.po_required === true,
        fuel_policy: normaliseFuelPolicy(client.fuel_policy),
        billing_method: normaliseBillingMethod(client.billing_method),
      }));
    } else {
      setForm({
        name: "", company: initialCompany ?? "", billing_email: "", client_type: "",
        email: "", phone: "", address: "", notes: "",
        payment_terms: "", po_required: false, fuel_policy: DEFAULT_FUEL_POLICY,
        billing_method: DEFAULT_BILLING_METHOD,
        rate_card_active: false, rate_per_mile: "", minimum_charge: "",
        agreed_price: "", waiting_rate_per_hour: "", rate_card_notes: "",
      });
    }
  }, [client, open, initialCompany]);

  useEffect(() => {
    if (!client || !open || !canEditRateCard) {
      setRates("ready");
      return;
    }
    let cancelled = false;
    setRates("loading");
    setForm((f) => ({ ...f, ...NO_RATES }));
    getClientRateCardRow(client.id)
      .then((rc) => {
        if (cancelled) return;
        const saved = rateFields(rc);
        setSavedRates(saved);
        setForm((f) => ({ ...f, ...saved }));
        setRates("ready");
      })
      .catch(() => {
        if (!cancelled) setRates("failed");
      });
    return () => {
      cancelled = true;
    };
  }, [client, open, canEditRateCard, ratesAttempt]);

  const parseNum = (v: string): number | null => {
    const t = v.trim();
    if (!t) return null;
    const n = Number(t);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };

  const similarClients = findSimilarClients(form.company.trim() || form.name.trim(), existingClients ?? [], client?.id);

  const validatedPayload = () => {
    const trimmedCompany = form.company.trim();
    const trimmedBillingEmail = form.billing_email.trim();
    const trimmedClientType = form.client_type.trim();
    const trimmedName = form.name.trim();

    // Quick-create requirements (Phase 3): company + billing email + client type
    if (!isEdit) {
      if (!trimmedCompany) {
        toast({ title: "Company name is required", variant: "destructive" });
        return;
      }
      if (!trimmedBillingEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedBillingEmail)) {
        toast({ title: "A valid billing email is required", variant: "destructive" });
        return;
      }
      if (!trimmedClientType) {
        toast({ title: "Client type is required", variant: "destructive" });
        return;
      }
    } else if (!trimmedName && !trimmedCompany) {
      toast({ title: "Name or company is required", variant: "destructive" });
      return;
    }

    // Default contact name to company name when blank, so legacy contact-name field is satisfied.
    return {
      name: trimmedName || trimmedCompany,
      company: trimmedCompany || null,
      billing_email: trimmedBillingEmail || null,
      client_type: trimmedClientType || null,
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      address: form.address.trim() || null,
      notes: form.notes.trim() || null,
      payment_terms: form.payment_terms || null,
      po_required: form.po_required,
      fuel_policy: form.fuel_policy,
      // Sent only once the column exists (the client row has it) or self-billing is
      // chosen, so saving keeps working in the gap before the migration is released.
      ...(client?.billing_method !== undefined || form.billing_method !== DEFAULT_BILLING_METHOD
        ? { billing_method: form.billing_method }
        : {}),
      // Editing leaves an archived client archived. Restoring is its own action.
      ...(isEdit ? {} : { is_active: true }),
    };
  };

  const saveRates = async (savedClientId: string) => {
    // Rate card lives in a separate admin-only table. Only attempt write
    // when the actor is admin/super_admin — RLS will reject anyone else. When editing,
    // only write rates that loaded and were then changed.
    const ratesChanged = rates === "ready" && RATE_KEYS.some((k) => form[k] !== savedRates[k]);
    if (canEditRateCard && savedClientId && (!isEdit || ratesChanged)) {
      await upsertClientRateCard(savedClientId, {
        rate_card_active: form.rate_card_active,
        rate_per_mile: parseNum(form.rate_per_mile),
        minimum_charge: parseNum(form.minimum_charge),
        agreed_price: parseNum(form.agreed_price),
        waiting_rate_per_hour: parseNum(form.waiting_rate_per_hour),
        rate_card_notes: form.rate_card_notes.trim() || null,
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const payload = validatedPayload();
    if (!payload) return;

    try {
      let savedClientId: string;
      let createdClient: Client | null = null;
      if (isEdit && client) {
        await updateMutation.mutateAsync({ id: client.id, input: payload });
        savedClientId = client.id;
      } else {
        createdClient = (await createMutation.mutateAsync({ ...payload, is_active: true })) as Client;
        savedClientId = createdClient?.id;
      }

      await saveRates(savedClientId);

      toast({ title: isEdit ? "Client updated" : "Client created" });
      onOpenChange(false);

      // After fresh creation, hand the client back to an inline caller, or
      // route to profile completion.
      if (!isEdit && savedClientId) {
        if (onCreated && createdClient) onCreated(createdClient);
        else navigate(`/control/clients/${savedClientId}/complete?created=1`);
      }
    } catch (err) {
      toast({
        title: "Save failed",
        description: clientSaveError(err),
        variant: "destructive",
      });
    }
  };

  const isPending = createMutation.isPending || updateMutation.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit Client" : "New Client"}</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <Label htmlFor="client-company">Company {!isEdit && "*"}</Label>
            <Input
              id="client-company"
              value={form.company}
              onChange={(e) => setForm((f) => ({ ...f, company: e.target.value }))}
              placeholder="Company name"
              autoFocus={!isEdit}
            />
            {similarClients.length > 0 && (
              <p className="mt-1 text-xs text-warning" role="status">
                Looks like an existing client:{" "}
                {similarClients.slice(0, 3).map((c) => (c.company || c.name).trim()).join(", ")}
                {similarClients.some((c) => c.is_active === false) ? " (some archived)" : ""}. Check this isn't a duplicate —
                jobs split across two profiles won't show together in Invoice Prep.
              </p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="client-billing-email">Billing email {!isEdit && "*"}</Label>
              <Input
                id="client-billing-email"
                type="email"
                value={form.billing_email}
                onChange={(e) => setForm((f) => ({ ...f, billing_email: e.target.value }))}
                placeholder="billing@example.com"
              />
              <EmailTypoHint value={form.billing_email} onAccept={(v) => setForm((f) => ({ ...f, billing_email: v }))} />
            </div>
            <div>
              <Label htmlFor="client-type">Client type {!isEdit && "*"}</Label>
              <select
                id="client-type"
                value={form.client_type}
                onChange={(e) => setForm((f) => ({ ...f, client_type: e.target.value }))}
                className="mt-1 h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
              >
                <option value="">Select…</option>
                <option value="dealer">Dealer</option>
                <option value="auction">Auction</option>
                <option value="leasing">Leasing</option>
                <option value="trade">Trade</option>
                <option value="private">Private</option>
                <option value="other">Other</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="client-payment-terms">Payment terms</Label>
              <select
                id="client-payment-terms"
                value={form.payment_terms}
                onChange={(e) => setForm((f) => ({ ...f, payment_terms: e.target.value }))}
                className="mt-1 h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
              >
                <option value="">Not set</option>
                <option value="Due on receipt">Due on receipt</option>
                <option value="Net 7">7 days</option>
                <option value="Net 14">14 days</option>
                <option value="Net 30">30 days</option>
                <option value="Net 60">60 days</option>
                {!!form.payment_terms &&
                  !["Due on receipt", "Net 7", "Net 14", "Net 30", "Net 60"].includes(form.payment_terms) && (
                    <option value={form.payment_terms}>{form.payment_terms}</option>
                  )}
              </select>
              <p className="mt-1 text-[11px] text-muted-foreground">Sets the due date on invoices.</p>
            </div>
            <div className="flex items-start gap-2 pt-6">
              <input
                id="client-po-required"
                type="checkbox"
                checked={form.po_required}
                onChange={(e) => setForm((f) => ({ ...f, po_required: e.target.checked }))}
                className="mt-1 h-4 w-4 rounded border-input"
              />
              <Label htmlFor="client-po-required" className="text-sm font-normal leading-snug">
                PO required
                <span className="block text-[11px] text-muted-foreground">
                  Block invoices without a PO / reference.
                </span>
              </Label>
            </div>
          </div>
          <div>
            <Label htmlFor="client-name">Primary contact name</Label>
            <Input
              id="client-name"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="Optional — defaults to company"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="client-email">Email</Label>
              <Input
                id="client-email"
                type="email"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                placeholder="email@example.com"
              />
              <EmailTypoHint value={form.email} onAccept={(v) => setForm((f) => ({ ...f, email: v }))} />
            </div>
            <div>
              <Label htmlFor="client-phone">Phone</Label>
              <Input
                id="client-phone"
                type="tel"
                value={form.phone}
                onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                placeholder="+44..."
              />
            </div>
          </div>
          <div>
            <Label htmlFor="client-address">Billing Address</Label>
            <Textarea
              id="client-address"
              value={form.address}
              onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
              placeholder="Full billing address"
              rows={2}
            />
          </div>
          <div>
            <Label htmlFor="client-notes">Notes</Label>
            <Textarea
              id="client-notes"
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
              placeholder="Internal notes..."
              rows={2}
            />
          </div>

          <div className="space-y-1.5" data-testid="client-billing-method">
            <Label htmlFor="client-billing-method" className="text-xs">Invoicing</Label>
            <Select
              value={form.billing_method}
              onValueChange={(v) => setForm((f) => ({ ...f, billing_method: normaliseBillingMethod(v) }))}
            >
              <SelectTrigger id="client-billing-method">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BILLING_METHODS.map((m) => (
                  <SelectItem key={m} value={m}>{BILLING_METHOD_LABEL[m]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{BILLING_METHOD_HELP[form.billing_method]}</p>
          </div>

          <div className="space-y-1.5" data-testid="client-fuel-policy">
            <Label htmlFor="client-fuel-policy" className="text-xs">Fuel</Label>
            <Select
              value={form.fuel_policy}
              onValueChange={(v) => setForm((f) => ({ ...f, fuel_policy: normaliseFuelPolicy(v) }))}
            >
              <SelectTrigger id="client-fuel-policy">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FUEL_POLICIES.map((p) => (
                  <SelectItem key={p} value={p}>{FUEL_POLICY_LABEL[p]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">{FUEL_POLICY_HELP[form.fuel_policy]}</p>
          </div>

          {canEditRateCard && rates === "failed" && (
            <InlineError
              title="The rate card didn't load"
              action={<Button type="button" size="sm" variant="outline" onClick={() => setRatesAttempt((n) => n + 1)}>Try again</Button>}
            >
              You can still save the other details. The saved rates won't change.
            </InlineError>
          )}
          {canEditRateCard && rates !== "failed" && (
            <fieldset disabled={rates === "loading"} className="min-w-0">
            <SectionCard className="p-3">
              <SectionHeader
                icon={<Tag className="h-4 w-4" />}
                eyebrow="Pricing"
                title="Rate card"
                adminOnly
                right={
                  <>
                    <StatusPill tone={form.rate_card_active ? "success" : "neutral"}>
                      {form.rate_card_active ? "Active" : "Inactive"}
                    </StatusPill>
                    <Switch
                      id="rate-card-active"
                      checked={form.rate_card_active}
                      onCheckedChange={(v) =>
                        setForm((f) => ({ ...f, rate_card_active: v }))
                      }
                    />
                  </>
                }
              />
              <AdvisoryNote>
                Used by pricing suggestions only — never applied to invoices automatically.
              </AdvisoryNote>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="rc-rpm" className="text-xs">Rate £/mile</Label>
                  <Input
                    id="rc-rpm"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min={0}
                    value={form.rate_per_mile}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, rate_per_mile: e.target.value }))
                    }
                    placeholder="e.g. 1.40"
                  />
                </div>
                <div>
                  <Label htmlFor="rc-min" className="text-xs">Minimum charge £</Label>
                  <Input
                    id="rc-min"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min={0}
                    value={form.minimum_charge}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, minimum_charge: e.target.value }))
                    }
                    placeholder="e.g. 75"
                  />
                </div>
                <div>
                  <Label htmlFor="rc-flat" className="text-xs">Flat agreed price £</Label>
                  <Input
                    id="rc-flat"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min={0}
                    value={form.agreed_price}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, agreed_price: e.target.value }))
                    }
                    placeholder="optional"
                  />
                </div>
                <div>
                  <Label htmlFor="rc-wait" className="text-xs">Waiting £/hour</Label>
                  <Input
                    id="rc-wait"
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min={0}
                    value={form.waiting_rate_per_hour}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, waiting_rate_per_hour: e.target.value }))
                    }
                    placeholder="e.g. 25"
                  />
                </div>
              </div>
              <div>
                <Label htmlFor="rc-notes" className="text-xs">Rate card notes</Label>
                <Textarea
                  id="rc-notes"
                  value={form.rate_card_notes}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, rate_card_notes: e.target.value }))
                  }
                  placeholder="Internal notes about this rate card..."
                  rows={2}
                />
              </div>
            </SectionCard>
            </fieldset>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={isPending}>
              {isPending && <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />}
              {isEdit ? "Save Changes" : "Create Client"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
