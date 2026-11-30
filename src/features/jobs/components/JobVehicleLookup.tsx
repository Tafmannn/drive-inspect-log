import { useRef, useState, type RefObject, type ReactNode } from "react";
import { Search, CheckCircle2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { lookupVehicle, type VehicleLookupResult } from "@/lib/vehicleLookupApi";
import { normalizeRegistration } from "@/lib/vehicleCompliance";
import { VehicleComplianceSummary } from "./VehicleComplianceCard";

type Props = Readonly<{
  formRef: RefObject<HTMLFormElement>;
  initialRegistration: string;
  disabled: boolean;
  onFound: (result: VehicleLookupResult) => void;
  children?: ReactNode;
  earliestDelivery?: string | null;
  onResultChange?: (result: VehicleLookupResult | null) => void;
}>;

function readRegistration(form: HTMLFormElement | null) {
  const value = form && new FormData(form).get("vehicle_reg");
  return typeof value === "string" ? value.trim() : "";
}
export function JobVehicleLookup({ formRef, initialRegistration, disabled, onFound, children, earliestDelivery, onResultChange }: Props) {
  const [result, setResult] = useState<VehicleLookupResult | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const revision = useRef(0);
  async function check() {
    if (inFlight.current) return;
    const reg = readRegistration(formRef.current);
    if (!reg) {
      toast({ title: "Enter a registration first.", variant: "destructive" });
      return;
    }
    const started = revision.current;
    inFlight.current = true;
    setBusy(true); setResult(null); onResultChange?.(null);
    try {
      const next = await lookupVehicle(reg);
      if (started !== revision.current || normalizeRegistration(readRegistration(formRef.current)) !== normalizeRegistration(reg)) return;
      if (!next.success || !next.registration || normalizeRegistration(next.registration) !== normalizeRegistration(reg)) {
        toast({ title: next.error || "DVLA could not verify this registration.", variant: "destructive" });
        return;
      }
      setResult(next);
      onResultChange?.(next);
      onFound(next);
    } catch {
      toast({ title: "DVLA lookup failed", variant: "destructive" });
    } finally {
      inFlight.current = false; setBusy(false);
    }
  }
  return <div>
    <Label htmlFor="vehicle_reg" className="text-sm font-medium">Registration *</Label>
    <div className="flex gap-2 mt-1">
      <Input id="vehicle_reg" name="vehicle_reg" placeholder="Vehicle registration" defaultValue={initialRegistration} autoCapitalize="characters" className="min-h-12 flex-1 font-semibold uppercase tracking-wide" onChange={() => { revision.current++; setResult(null); onResultChange?.(null); }} />
      <Button type="button" size="default" className="min-h-12 shrink-0 gap-1" disabled={disabled || busy} onClick={check}>
        <Search className="w-4 h-4" />{busy ? "Checking…" : "DVLA"}
      </Button>
    </div>
    <div role="status" aria-live="polite">{result && <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-success"><CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" /><span>Vehicle found: {[result.make, result.colour].filter(Boolean).join(" · ")}</span></p>}</div>
    {children}
    {result ? <div className="mt-3"><VehicleComplianceSummary registration={result.registration ?? ""} result={result} earliestDelivery={earliestDelivery} /></div> : <p className="mt-2 text-xs text-muted-foreground">MOT and tax unverified until DVLA lookup succeeds.</p>}
  </div>;
}
