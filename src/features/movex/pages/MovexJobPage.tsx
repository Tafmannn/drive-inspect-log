/**
 * Finish one accepted Movex job: the email gave the route, dates and price, the
 * app's screenshots give the rest. Everything stays editable, and nothing goes
 * live until a person presses the button.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ImagePlus, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { WarningCallout } from "@/components/ui-kit";
import { ControlHeader, ControlSection, ControlShell } from "@/features/control/components/shared/ControlShell";
import { isPlausiblePhone, normalizeUkPostcode } from "@/features/jobs/bookingValidation";
import { toast } from "@/hooks/use-toast";
import { CAR_MAKES } from "@/lib/carData";
import { formatGbp, ukDate } from "@/lib/formatDisplay";
import { isValidUkPostcode } from "@/lib/mapsApi";
import type { Job } from "@/lib/types";
import { lookupVehicle } from "@/lib/vehicleLookupApi";
import { cn } from "@/lib/utils";
import { movexActions, useJobChoices, useMovexAction, useMovexJob, useMovexSettings, type CarFields, type DraftFields, type MovexJob } from "../api/movexApi";
import { readMovexScreens, wrongJob, type MovexScreens } from "../lib/movexScreens";

const CAR: CarFields = { vehicle_reg: "", vehicle_make: "", vehicle_model: "", vehicle_colour: "", vehicle_fuel_type: "" };
const STOP = ["contact_name", "contact_phone", "company", "address_line1", "address_line2", "city", "postcode"] as const;
const OPTIONAL = new Set(["pickup_company", "delivery_company", "pickup_address_line2", "delivery_address_line2", "vehicle_fuel_type", "earliest_delivery_date", "job_notes"]);
const LABEL: Record<string, string> = {
  contact_name: "Contact", contact_phone: "Phone", company: "Company", address_line1: "Address", address_line2: "Address line 2", city: "Town or city", postcode: "Postcode",
  vehicle_reg: "Registration", vehicle_make: "Make", vehicle_model: "Model", vehicle_colour: "Colour", vehicle_fuel_type: "Fuel",
};

const pick = <K extends string>(job: Job | null, keys: readonly K[]) =>
  Object.fromEntries(keys.map((k) => [k, String((job as unknown as Record<string, unknown> | null)?.[k] ?? "")])) as Record<K, string>;
const CAR_KEYS = Object.keys(CAR) as (keyof CarFields)[];
const STOP_KEYS = (["pickup", "delivery"] as const).flatMap((s) => STOP.map((f) => `${s}_${f}` as const));

/** What still stops this going live, by field. Same rules as a hand-typed booking. */
function missingFields(d: DraftFields, back: CarFields | null): Set<string> {
  const out = new Set<string>();
  for (const [k, v] of Object.entries(d)) if (!OPTIONAL.has(k) && !v.trim()) out.add(k);
  for (const s of ["pickup", "delivery"] as const) {
    if (!isValidUkPostcode(d[`${s}_postcode`])) out.add(`${s}_postcode`);
    if (!isPlausiblePhone(d[`${s}_contact_phone`])) out.add(`${s}_contact_phone`);
  }
  if (back) for (const [k, v] of Object.entries(back)) if (!OPTIONAL.has(k) && !v.trim()) out.add(`back.${k}`);
  return out;
}

export default function MovexJobPage() {
  const { movexId = "" } = useParams();
  const query = useMovexJob(movexId);
  const data = query.data;
  return (
    <ControlShell className="[&>div]:max-w-3xl">
      <ControlHeader
        title={data ? `Movex job ${data.movex.movex_job_id}` : "Movex job"}
        subtitle={data ? `${data.movex.from_postcode ?? "?"} to ${data.movex.to_postcode ?? "?"}` : undefined}
        actions={<Button asChild size="sm" variant="outline" className="min-h-11 lg:min-h-0"><Link to="/control/movex">All Movex jobs</Link></Button>}
      />
      {query.isLoading ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 aria-hidden className="h-4 w-4 animate-spin" />Loading the job</p>
        : query.error ? <WarningCallout severity="critical">{(query.error as Error).message}</WarningCallout>
        : !data ? <WarningCallout severity="warning">This Movex job isn't here any more.</WarningCallout>
        : !data.job ? <MatchJob movex={data.movex} />
        : data.job.status !== "draft" ? (
          <WarningCallout severity="success" action={<Link className="shrink-0 font-semibold text-primary underline" to={`/jobs/${data.job.id}?from=%2Fcontrol%2Fmovex`}>Open {data.job.external_job_number}</Link>}>This job is live. Make changes on the job itself.</WarningCallout>
        ) : <Finish key={`${data.job.id}:${data.job.updated_at}`} movex={data.movex} job={data.job} returnJob={data.returnJob} />}
    </ControlShell>
  );
}

/** Not linked yet: it could be a job already typed in, or a new one. */
function MatchJob({ movex }: { movex: MovexJob }) {
  const settings = useMovexSettings();
  const choices = useJobChoices(settings.data?.client_id, movex.collection_date, true);
  const link = useMovexAction(movexActions.link);
  const flat = (v: string | null) => (v ?? "").replace(/\s/g, "").toUpperCase();
  const going = (choices.data ?? []).filter((c) => flat(c.pickup_postcode) === flat(movex.from_postcode) && flat(c.delivery_postcode) === flat(movex.to_postcode));
  const coming = (choices.data ?? []).filter((c) => flat(c.pickup_postcode) === flat(movex.to_postcode) && flat(c.delivery_postcode) === flat(movex.from_postcode));
  const [out, setOut] = useState("");
  const [back, setBack] = useState("");
  const send = (jobId: string | null) => link.mutate({ id: movex.id, jobId, returnJobId: jobId ? back || null : null }, { onError: (e) => toast({ title: "Couldn't match the job", description: (e as Error).message, variant: "destructive" }) });
  const select = "mt-1 h-11 w-full rounded-md border border-input bg-card px-3 text-base sm:h-10 sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
  const option = (c: (typeof going)[number]) => <option key={c.id} value={c.id}>{c.external_job_number} · {c.vehicle_reg} · {ukDate(c.job_date) ?? "No date"}</option>;
  return (
    <ControlSection title="Is this job already in Axentra?" description={`Collection ${ukDate(movex.collection_date) ?? "date not known"}${movex.agreed_price ? `, agreed at ${formatGbp(movex.agreed_price)}` : ""}`}>
      <div className="space-y-4 text-sm">
        {choices.error ? <WarningCallout severity="critical">{(choices.error as Error).message}</WarningCallout> : choices.isLoading || settings.isLoading ? <p role="status">Looking for it</p>
          : !going.length ? <p>No job in Axentra has this route around that date.</p> : (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div><Label htmlFor="match-out">Job</Label><select id="match-out" className={select} value={out} onChange={(e) => setOut(e.target.value)}><option value="">Choose a job</option>{going.map(option)}</select></div>
                {coming.length > 0 && <div><Label htmlFor="match-back">Return car</Label><select id="match-back" className={select} value={back} onChange={(e) => setBack(e.target.value)}><option value="">None</option>{coming.map(option)}</select></div>}
              </div>
              <Button size="sm" className="min-h-11 lg:min-h-0" disabled={!out || link.isPending} onClick={() => send(out)}>This is the job</Button>
            </div>
          )}
        <Button size="sm" variant="outline" className="min-h-11 lg:min-h-0" disabled={link.isPending} onClick={() => send(null)}>It isn't there, make a draft</Button>
      </div>
    </ControlSection>
  );
}

function Finish({ movex, job, returnJob }: { movex: MovexJob; job: Job; returnJob: Job | null }) {
  const navigate = useNavigate();
  const save = useMovexAction(movexActions.saveDraft);
  const [draft, setDraft] = useState<DraftFields>(() => pick(job, [...CAR_KEYS, ...STOP_KEYS, "job_date", "earliest_delivery_date", "job_notes"] as const) as DraftFields);
  const [back, setBack] = useState<CarFields | null>(() => (returnJob ? (pick(returnJob, CAR_KEYS) as CarFields) : null));
  const [price, setPrice] = useState(movex.price == null ? "" : movex.price.toFixed(2));
  const [unsure, setUnsure] = useState<Set<string>>(new Set());
  const [notes, setNotes] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [showMissing, setShowMissing] = useState(false);
  // A detail typed here is never replaced by a screenshot or a lookup.
  const typed = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const missing = useMemo(() => missingFields(draft, back), [draft, back]);
  const priceN = price.trim() === "" ? null : Number(price);
  const priceBad = priceN != null && !(priceN >= 0 && /^\d+(\.\d{1,2})?$/.test(price.trim()));

  const edit = (name: string, set: (v: string) => void) => (v: string) => {
    typed.current.add(name);
    setUnsure((u) => { const n = new Set(u); n.delete(name); return n; });
    set(v);
  };
  const editDraft = (k: keyof DraftFields) => edit(k, (v) => setDraft((d) => ({ ...d, [k]: v })));
  const editBack = (k: keyof CarFields) => edit(`back.${k}`, (v) => setBack((b) => ({ ...(b ?? CAR), [k]: v })));

  /** Checks a registration with DVLA: fills gaps, and points out a make that doesn't match. */
  const checkCar = async (reg: string, make: string | undefined, prefix: "" | "back.") => {
    try {
      const found = await lookupVehicle(reg);
      if (!alive.current || !found.success || !found.make) return `${reg} couldn't be checked with DVLA. Make sure it's right.`;
      const fill = (c: CarFields): CarFields => ({
        ...c, vehicle_make: c.vehicle_make || (CAR_MAKES.find((m) => m.toLowerCase() === found.make!.toLowerCase()) ?? found.make!),
        vehicle_colour: c.vehicle_colour || (found.colour ? found.colour[0].toUpperCase() + found.colour.slice(1).toLowerCase() : ""),
        vehicle_fuel_type: c.vehicle_fuel_type || (found.fuelType ? found.fuelType[0].toUpperCase() + found.fuelType.slice(1).toLowerCase() : ""),
      });
      if (prefix) setBack((b) => (b ? fill(b) : b)); else setDraft((d) => ({ ...d, ...fill(d) }));
      const same = (a: string, b: string) => { const f = (v: string) => v.toLowerCase().replace(/[^a-z]/g, ""); return f(a).includes(f(b)) || f(b).includes(f(a)); };
      if (make && !same(make, found.make)) {
        setUnsure((u) => new Set(u).add(`${prefix}vehicle_reg`));
        return `DVLA says ${reg} is a ${found.make}, but the screenshot says ${make}. Check the registration.`;
      }
      return null;
    } catch {
      return `${reg} couldn't be checked with DVLA. Make sure it's right.`;
    }
  };

  const apply = async (read: MovexScreens) => {
    const wrong = wrongJob(read, { movexJobId: movex.movex_job_id, from: movex.from_postcode, to: movex.to_postcode });
    if (wrong) { setProblem(wrong); return; }
    const said: string[] = [];
    const marks = new Set<string>();
    const next: Partial<DraftFields> = {};
    const put = (k: keyof DraftFields, v: string | undefined, from: string) => {
      if (!v || typed.current.has(k)) return;
      next[k] = v;
      if (read.unsure.has(from)) marks.add(k);
    };
    for (const side of ["pickup", "delivery"] as const) {
      const stop = read[side];
      // An address read afresh replaces a remembered one whole, so two addresses never mix.
      if (stop.address_line1 && !typed.current.has(`${side}_address_line2`)) next[`${side}_address_line2`] = "";
      for (const k of STOP) put(`${side}_${k}`, stop[k], k.startsWith("address") ? `${side}.address` : `${side}.${k}`);
      if (stop.contact_phone) marks.add(`${side}_contact_phone`); // nothing to check a number against
    }
    const carOf = (i: number, prefix: "" | "back."): Partial<CarFields> => {
      const { isReturn: _return, ...car } = read.cars[i];
      if (read.unsure.has(`car${i + 1}.vehicle_reg`)) marks.add(`${prefix}vehicle_reg`);
      return Object.fromEntries(Object.entries(car).filter(([k, v]) => v && !typed.current.has(prefix + k)));
    };
    const outbound = read.cars.findIndex((c) => !c.isReturn);
    if (outbound >= 0) Object.assign(next, carOf(outbound, ""));
    const returning = read.cars.findIndex((c, i) => i !== outbound && c.isReturn);
    if (returning >= 0) { const car = carOf(returning, "back."); setBack((b) => ({ ...(b ?? CAR), ...car })); }
    if (read.cars.length > (outbound >= 0 ? 1 : 0) + (returning >= 0 ? 1 : 0)) said.push("There is another car on this job without a return marker. Book it separately.");
    if (read.price != null && movex.agreed_price != null && read.price !== Number(movex.agreed_price)) {
      said.push(`The screenshot shows ${formatGbp(read.price)}, but the acceptance email said ${formatGbp(movex.agreed_price)}. Check the price.`);
      marks.add("price");
    }
    if (!Object.keys(next).length && returning < 0) { setProblem("No job details could be read. Use screenshots of the Movex app's job page, as they were taken."); return; }
    if (!read.jobId && !read.pickup.postcode && !read.delivery.postcode) said.push("The job number wasn't in these screenshots, so check they are for this job.");
    setDraft((d) => ({ ...d, ...next }));
    setUnsure(marks);
    setNotes(said);
    const cars = [outbound >= 0 ? { ...read.cars[outbound], prefix: "" as const } : null, returning >= 0 ? { ...read.cars[returning], prefix: "back." as const } : null].filter((c) => !!c);
    const checks = await Promise.all(cars.map((c) => checkCar(c.vehicle_reg, c.vehicle_make, c.prefix)));
    if (alive.current) setNotes([...said, ...checks.filter((c): c is string => !!c)]);
  };

  const upload = async (files: File[]) => {
    if (!files.length) return;
    setProblem(null); setNotes([]);
    setReading("Getting the reader ready");
    try {
      const { readScreens } = await import("../lib/readScreens");
      const screens = await readScreens(files, (done, total) => alive.current && setReading(`Read ${done} of ${total}`));
      if (alive.current) await apply(readMovexScreens(screens, { from: movex.from_postcode, to: movex.to_postcode }));
    } catch (e) {
      if (alive.current) setProblem((e as Error).message || "The screenshots couldn't be read.");
    } finally {
      if (alive.current) setReading(null);
    }
  };

  const submit = (ready: boolean) => {
    setShowMissing(ready);
    if (priceBad || (ready && missing.size)) return;
    const tidy: DraftFields = { ...draft, pickup_postcode: normalizeUkPostcode(draft.pickup_postcode), delivery_postcode: normalizeUkPostcode(draft.delivery_postcode) };
    save.mutate({ id: movex.id, job: tidy, returnCar: back, price: priceN, ready, seen: job.updated_at }, {
      onSuccess: () => {
        toast(ready ? { title: back ? "Both jobs are live" : "The job is live", description: "Give it a driver from the job queue." } : { title: "Saved. It's still a draft." });
        navigate(ready ? "/control/jobs?view=unassigned" : "/control/movex");
      },
      onError: (e) => toast({ title: "Not saved", description: (e as Error).message, variant: "destructive" }),
    });
  };

  const field = (name: string, value: string, onChange: (v: string) => void, props: Omit<FieldProps, "name" | "value" | "onChange" | "label"> & { label?: string } = {}) => (
    <Field name={name} value={value} onChange={onChange} label={props.label ?? LABEL[name.replace(/^(back\.|pickup_|delivery_)/, "")]} check={unsure.has(name)} missing={showMissing && missing.has(name)} optional={OPTIONAL.has(name.replace("back.", ""))} {...props} />
  );
  const stop = (side: "pickup" | "delivery") => (
    <ControlSection title={side === "pickup" ? "Collection" : "Delivery"}>
      <div className="grid gap-3 sm:grid-cols-2">
        {STOP.map((k) => { const n = `${side}_${k}` as const; return <div key={n}>{field(n, draft[n], editDraft(n), k === "contact_phone" ? { type: "tel" } : {})}</div>; })}
        {side === "pickup" ? field("job_date", draft.job_date, editDraft("job_date"), { type: "date", label: "Collection date" }) : field("earliest_delivery_date", draft.earliest_delivery_date, editDraft("earliest_delivery_date"), { type: "date", label: "Delivery date" })}
      </div>
    </ControlSection>
  );
  const busy = !!reading || save.isPending;

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(true); }}>
      {movex.cancelled_at && <WarningCallout severity="critical">Movex says this job is cancelled.</WarningCallout>}
      {movex.has_release_note && <WarningCallout severity="warning">This job needs a release note to collect the car. It's in the Movex app.</WarningCallout>}

      <ControlSection title="Movex screenshots" description="The top of the job page, the vehicle, collection and delivery. Choose them all at once.">
        <label className={cn("flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-input bg-muted/40 px-4 text-sm font-semibold hover:bg-muted focus-within:ring-2 focus-within:ring-ring", busy && "pointer-events-none opacity-60")}>
          {reading ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <ImagePlus aria-hidden className="h-4 w-4" />}
          <span role="status">{reading ?? "Add screenshots"}</span>
          <input type="file" accept="image/*" multiple className="sr-only" disabled={busy} onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; void upload(files); }} />
        </label>
        <p className="mt-2 text-xs text-muted-foreground">They are read on this device and not saved.</p>
        {problem && <WarningCallout severity="critical" className="mt-3">{problem}</WarningCallout>}
        {notes.map((n) => <WarningCallout key={n} severity="warning" className="mt-2">{n}</WarningCallout>)}
        {unsure.size > 0 && <WarningCallout severity="info" className="mt-2">Check the details marked “Check this” against the Movex app.</WarningCallout>}
      </ControlSection>

      <ControlSection title={back ? "Outbound car" : "Vehicle"}>
        <div className="grid gap-3 sm:grid-cols-2">{CAR_KEYS.map((k) => <div key={k}>{field(k, draft[k], editDraft(k))}</div>)}</div>
      </ControlSection>
      {stop("pickup")}
      {stop("delivery")}

      {back ? (
        <ControlSection title="Return car" description="Same route backwards. Booked as its own job, with no extra price." actions={<Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setBack(null)}>Remove</Button>}>
          <div className="grid gap-3 sm:grid-cols-2">{CAR_KEYS.map((k) => <div key={k}>{field(`back.${k}`, back[k], editBack(k))}</div>)}</div>
        </ControlSection>
      ) : <Button type="button" variant="outline" className="min-h-11 w-full" disabled={busy} onClick={() => setBack(CAR)}>Add a return car</Button>}

      <ControlSection title="Price" description={back ? "One price for both journeys" : undefined}>
        <div className="max-w-56"><Field name="price" label="Job price (£)" value={price} onChange={edit("price", setPrice)} inputMode="decimal" check={unsure.has("price")} optional error={priceBad ? "Enter pounds and pence, like 113.20." : undefined} /></div>
        {movex.agreed_price != null && movex.net_price != null && <p className="mt-2 text-xs text-muted-foreground">Agreed at {formatGbp(movex.agreed_price)}, less {formatGbp(Number(movex.fee_amount) + Number(movex.fee_vat_amount))} Movex fee, is {formatGbp(movex.net_price)}.</p>}
      </ControlSection>

      <ControlSection title="Notes"><Textarea aria-label="Notes" rows={3} className="text-base sm:text-sm" value={draft.job_notes} onChange={(e) => editDraft("job_notes")(e.target.value)} /></ControlSection>

      {showMissing && missing.size > 0 && <WarningCallout severity="critical">Fill in the details marked in red before this goes live.</WarningCallout>}
      <div className="flex flex-col gap-2 pb-6 sm:flex-row">
        <Button type="submit" className="min-h-11" disabled={busy}>{save.isPending && <Loader2 aria-hidden className="mr-2 h-4 w-4 animate-spin" />}{back ? "Create both jobs" : "Create the job"}</Button>
        <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={() => submit(false)}>Save as a draft</Button>
      </div>
    </form>
  );
}

interface FieldProps {
  name: string; label: string; value: string; onChange: (v: string) => void;
  type?: string; inputMode?: "decimal"; check?: boolean; missing?: boolean; optional?: boolean; error?: string;
}
function Field({ name, label, value, onChange, type = "text", inputMode, check, missing, optional, error }: FieldProps) {
  const id = useId();
  const note = error ?? (missing ? (value.trim() ? "Check this is complete" : "Needed") : check ? "Check this" : null);
  return (
    <div>
      <Label htmlFor={id}>{label}{optional && name !== "price" && <span className="font-normal text-muted-foreground"> (optional)</span>}</Label>
      <Input id={id} name={name} type={type} inputMode={inputMode} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={!!(error || missing)} aria-describedby={note ? `${id}-n` : undefined}
        className={cn("mt-1 h-11 text-base sm:h-10 sm:text-sm", (error || missing) && "border-destructive", check && !missing && "border-warning bg-warning-soft", name.endsWith("vehicle_reg") && "uppercase")} />
      {note && <p id={`${id}-n`} className={cn("mt-1 text-xs", error || missing ? "text-destructive" : "text-warning")}>{note}</p>}
    </div>
  );
}
