import { useEffect, useId, useRef, useState, type RefObject, type ReactNode } from "react";
import { UKPlate } from "@/components/UKPlate";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { Search, Pencil, ChevronUp } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { lookupVehicle, type VehicleLookupResult } from "@/lib/vehicleLookupApi";
import { normalizeRegistration } from "@/lib/vehicleCompliance";
import { AUTOFILL_LABEL, resolveVehicleIdentity, type AutofillField } from "@/lib/vehicleIdentity";
import { VehicleComplianceSummary } from "./VehicleComplianceCard";

type Props = Readonly<{
  formRef: RefObject<HTMLFormElement>;
  initialRegistration: string;
  disabled: boolean;
  /** Called with a result for this registration when either provider identified the
   *  vehicle. Returns the fields kept because the user had set them. */
  onFound: (result: VehicleLookupResult, overwrite?: boolean) => AutofillField[] | void;
  /** Called once when the registration is edited away from the checked vehicle. */
  onStale?: () => void;
  onPresentationChange?: (result: VehicleLookupResult | null) => void;
  children?: ReactNode;
  identityFields?: ReactNode;
  identityErrors?: boolean;
  /** The registration itself failed validation (its message is rendered by `children`). */
  registrationError?: boolean;
}>;

function readRegistration(form: HTMLFormElement | null) {
  const value = form && new FormData(form).get("vehicle_reg");
  return typeof value === "string" ? value.trim() : "";
}
const list = (fields: AutofillField[]) => fields.map(f => AUTOFILL_LABEL[f]).join(", ");

export function JobVehicleLookup({ formRef, initialRegistration, disabled, onFound, onStale, onPresentationChange, children, identityFields, identityErrors, registrationError }: Props) {
  const online = useOnlineStatus();
  const [result, setResult] = useState<VehicleLookupResult | null>(null);
  useEffect(() => { onPresentationChange?.(result); }, [result, onPresentationChange]);
  const [kept, setKept] = useState<AutofillField[]>([]);
  const [busy, setBusy] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const [edited, setEdited] = useState(false);
  const fieldId = useId();
  const applying = useRef(false);
  const inFlight = useRef(false);
  const identity = resolveVehicleIdentity(result, result?.registration ?? "");
  const complete = Boolean(identity.make && identity.model && identity.colour && !identity.conflicts.length);
  const canCollapse = complete && !kept.length && !edited && !identityErrors;
  const showFields = expanded || !canCollapse;
  function apply(next: VehicleLookupResult, overwrite?: boolean) {
    applying.current = true;
    try {
      const nextKept = (overwrite ? onFound(next, true) : onFound(next)) || [];
      setKept(nextKept);
      setEdited(false);
      setExpanded(nextKept.length > 0);
      return nextKept;
    } finally { applying.current = false; }
  }
  const revision = useRef(0);
  const checked = useRef<string | null>(null);
  async function check() {
    if (inFlight.current) return;
    const reg = readRegistration(formRef.current);
    if (!reg) {
      toast({ title: "Enter a registration first.", variant: "destructive" });
      return;
    }
    const started = revision.current;
    inFlight.current = true;
    setBusy(true); setResult(null); setKept([]); setExpanded(true); setEdited(false);
    try {
      const next = await lookupVehicle(reg);
      // Discard a response for a registration that is no longer in the field.
      if (started !== revision.current || normalizeRegistration(readRegistration(formRef.current)) !== normalizeRegistration(reg)) return;
      const matches = !!next.registration && normalizeRegistration(next.registration) === normalizeRegistration(reg);
      if (matches) setResult(next);
      const identity = resolveVehicleIdentity(matches ? next : null, reg);
      if (!identity.dvlaMatched && !identity.dvsaMatched) {
        toast({ title: next.error || "DVLA could not verify this registration.", variant: "destructive" });
        return;
      }
      checked.current = normalizeRegistration(reg);
      const keptFields = apply(next);
      const name = [identity.make?.value, identity.model?.value].filter(Boolean).join(" ") || "Vehicle";
      if (!identity.dvlaMatched) toast({ title: `Found: ${name} (DVSA)`, description: `${next.error ?? "DVLA unavailable."} Road tax and DVLA MOT status remain unverified.` });
      else toast({ title: `Found: ${name}${identity.colour ? ` (${identity.colour.value})` : ""}`, description: keptFields.length ? `Kept your entries for ${list(keptFields)}.` : undefined });
    } catch {
      toast({ title: "DVLA lookup failed", variant: "destructive" });
    } finally {
      inFlight.current = false; setBusy(false);
    }
  }
  function registrationEdited(value: string) {
    revision.current++;
    setResult(null); setKept([]); setExpanded(true); setEdited(false);
    if (checked.current && normalizeRegistration(value) !== checked.current) {
      checked.current = null;
      onStale?.();
    }
  }
  return <div className="space-y-2">
    <Label htmlFor="vehicle_reg" className="text-sm font-medium">Registration *</Label>
    <div className="flex gap-2 mt-1">
      <Input id="vehicle_reg" name="vehicle_reg" placeholder="e.g. AB12 CDE" defaultValue={initialRegistration} autoCapitalize="characters" autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="search" className="flex-1 min-w-0 uppercase placeholder:normal-case" aria-invalid={registrationError || undefined} aria-describedby={registrationError ? "vehicle_reg-error" : undefined}
        onChange={e => registrationEdited(e.target.value)}
        // Enter checks the vehicle rather than submitting the booking step.
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (!disabled && !busy && online) void check(); } }} />
      <Button type="button" variant="outline" size="sm" className="shrink-0 gap-1 h-10" disabled={disabled || busy || !online} onClick={check}>
        <Search className="w-4 h-4" />{busy ? "Checking…" : "Check vehicle"}
      </Button>
    </div>
    {!online && <p className="mt-2 text-xs text-muted-foreground">Offline — new vehicle checks require a connection.</p>}
    {busy && <p className="mt-2 text-xs text-muted-foreground" role="status">Checking DVLA and DVSA…</p>}
    {children}
    {result ? <div className="mt-3 space-y-2 min-w-0">
      {(identity.dvlaMatched || identity.dvsaMatched) && <UKPlate size="standard" reg={result.registration} />}
      {kept.length > 0 && <div className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 p-2 text-xs">
        <span className="min-w-0 flex-1">Kept your entries for {list(kept)}; they differ from the lookup.</span>
        <Button type="button" size="sm" variant="outline" className="h-8" onClick={() => apply(result, true)}>Use lookup details</Button>
      </div>}
      <VehicleComplianceSummary registration={result.registration ?? ""} result={result} />
    </div> : !busy && <p className="mt-2 text-xs text-muted-foreground">MOT and tax unverified until DVLA lookup succeeds.</p>}
    {identityFields && <>
      {edited && result && <p className="text-xs text-muted-foreground">Vehicle details edited — compare your entries with the lookup above.</p>}
      {canCollapse && <Button type="button" variant="ghost" size="sm" className="w-full justify-between text-primary" aria-expanded={showFields} aria-controls={fieldId} onClick={() => setExpanded(v => !v)}>
        {showFields ? "Hide vehicle details" : "Edit vehicle details"}{showFields ? <ChevronUp className="h-4 w-4" /> : <Pencil className="h-4 w-4" />}
      </Button>}
      <div id={fieldId} hidden={!showFields} className="space-y-4" onChangeCapture={() => { if (!applying.current) { setEdited(true); setExpanded(true); } }} onClickCapture={event => { if ((event.target as HTMLElement).closest("button")) { setEdited(true); setExpanded(true); } }}>
        {identityFields}
      </div>
    </>}
  </div>;
}
