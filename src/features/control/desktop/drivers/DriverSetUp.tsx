/** A driver's details on one page. The phone asks for the same things in steps, and both save through the same place. */
import { useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import { EMPLOYMENT_TYPES } from "@/lib/driverProfileConstants";
import { DRIVER_DOC_SLOTS, LICENCE_CATEGORIES, PAYOUT_TERMS, REGION_PRESETS, RIGHT_TO_WORK } from "@/features/onboarding/lib/driverSetUp";
import { useDriverSetUp, type DriverSetUpData } from "@/features/onboarding/hooks/useDriverSetUp";
import { ChoiceField, Field, FieldGroup, LongField, SaveRow } from "../admin/fields";
import { Card, Go } from "../job/parts";
import { Failed, Loading, Note, Page } from "../platform/parts";
import { DocumentsCard } from "../records/DocumentsCard";
import { Chips, SaveBar, Tick } from "../records/parts";
import { useGoToHash } from "../records/useGoToHash";
import { listText } from "../platform/when";

const NEEDED: [keyof DriverSetUpData, string][] = [["full_name", "full name"], ["phone", "phone"], ["licence_number", "licence number"], ["licence_expiry", "licence end date"], ["right_to_work", "right to work"]];
const pairs = (options: readonly { value: string; label: string }[], blank?: string) => [...(blank ? [["", blank] as const] : []), ...options.map((o) => [o.value, o.label] as const)];

export function DriverSetUp() {
  const { userId = "" } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { data, setData, set, persist, load, loading, failed, saving, orgId, driverProfileId, termsUnknown } = useDriverSetUp(userId);
  const loaded = useRef<DriverSetUpData | null>(null);
  const [said, setSaid] = useState<string[]>([]);
  if (!loading && !failed && !loaded.current) loaded.current = data;
  useGoToHash(!loading && !failed);

  const isNew = !driverProfileId;
  const to = isNew ? "/control/drivers" : `/admin/drivers/${userId}`;
  const back = <Go to={to}><ArrowLeft aria-hidden className="h-3.5 w-3.5" />{isNew ? "All drivers" : "Back to driver"}</Go>;
  if (loading) return <Page title="Driver details" tools={back}><Loading rows={6} /></Page>;
  if (failed) return <Page title="Driver details" tools={back}><Failed noun="this driver's details" retry={load} /></Page>;

  const changed = JSON.stringify(loaded.current) !== JSON.stringify(data);
  const blank = NEEDED.filter(([k]) => !String(data[k] ?? "").trim()).map(([, label]) => label);
  const save = async () => {
    setSaid(blank);
    if (blank.length) return;
    if (!(await persist())) return;
    loaded.current = data;
    await client.invalidateQueries();
    toast({ title: isNew ? "Driver added" : "Driver details saved", variant: "success" });
    if (!isNew) void navigate(`/admin/drivers/${userId}`, { replace: true });
  };
  const text = (key: { [K in keyof DriverSetUpData]: DriverSetUpData[K] extends string | null ? K : never }[keyof DriverSetUpData], label: string, type?: string, required?: boolean, caps?: boolean) => (
    <Field label={label} type={type} required={required} value={(data[key] as string | null) ?? ""} onChange={(v) => set(key, (caps ? v.toUpperCase() : v) as never)} />
  );
  const flip = (key: "licence_categories" | "preferred_regions" | "unavailable_regions", v: string) =>
    setData((now) => ({ ...now, [key]: (now[key] ?? []).includes(v) ? (now[key] ?? []).filter((x) => x !== v) : [...(now[key] ?? []), v] }));
  return (
    <Page
      title={isNew ? "Add driver details" : `${data.display_name || data.full_name || "Driver"}'s details`} tools={back}
      detail={isNew ? `${params.get("created") === "1" ? "Their account is ready. " : ""}Once these are saved, they can be given jobs.` : "Change what you need, then save once at the bottom."}
    >
      {!orgId && <Note>This person isn't in an organisation, so their details can't be saved. A super admin can add them to one.</Note>}
      <Card title="Who they are">
        <div className="space-y-4">
          <FieldGroup>{text("full_name", "Full name, as on the licence", undefined, true)}{text("display_name", "Name shown in the app")}{text("phone", "Phone", "tel", true)}{text("date_of_birth", "Date of birth", "date")}</FieldGroup>
          <FieldGroup title="Home address">{text("address_line1", "Address line 1")}{text("address_line2", "Address line 2")}{text("city", "Town or city")}{text("postcode", "Postcode")}</FieldGroup>
          <FieldGroup title="Emergency contact">{text("emergency_contact_name", "Name")}{text("emergency_contact_phone", "Phone", "tel")}</FieldGroup>
        </div>
      </Card>
      <div id="licence" className="scroll-mt-4">
        <Card title="Licence and right to work">
          <div><FieldGroup>
            {text("licence_number", "Licence number", undefined, true)}{text("licence_expiry", "Licence ends", "date", true)}
            <Chips label="Can drive" options={LICENCE_CATEGORIES} value={data.licence_categories ?? []} onToggle={(v) => flip("licence_categories", v)} />
            {text("endorsements", "Endorsements")}
            <ChoiceField label="Right to work *" value={data.right_to_work ?? ""} onChange={(v) => set("right_to_work", v)} options={pairs(RIGHT_TO_WORK, "Choose one")} />
            {text("trade_plate_number", "Trade plate", undefined, false, true)}
            <ChoiceField label="Employment" value={data.employment_type ?? "contractor"} onChange={(v) => set("employment_type", v)} options={pairs(EMPLOYMENT_TYPES)} />
          </FieldGroup></div>
        </Card>
      </div>
      <Card title="How they work">
        <div className="space-y-4">
          <FieldGroup>
            {text("home_postcode", "Starts from (postcode)", undefined, false, true)}
            <Field label="Most miles in a day" type="number" value={data.max_daily_distance == null ? "" : String(data.max_daily_distance)} onChange={(v) => set("max_daily_distance", v ? Number(v) : null)} />
            <Chips label="Prefers to work in" options={REGION_PRESETS} value={data.preferred_regions ?? []} onToggle={(v) => flip("preferred_regions", v)} />
            <Chips label="Won't work in" tone="no" options={REGION_PRESETS} value={data.unavailable_regions ?? []} onToggle={(v) => flip("unavailable_regions", v)} />
            <Tick label="Drives a manual" checked={data.manual_capable} onChange={(v) => set("manual_capable", v)} />
            <Tick label="Drives an automatic" checked={data.automatic_capable} onChange={(v) => set("automatic_capable", v)} />
            <Tick label="Drives electric vehicles" checked={data.ev_capable} onChange={(v) => set("ev_capable", v)} />
            <Tick label="Approved for prestige vehicles" checked={data.prestige_approved} onChange={(v) => set("prestige_approved", v)} />
          </FieldGroup>
          <LongField label="Availability, such as days off" value={data.availability_notes ?? ""} onChange={(v) => set("availability_notes", v)} />
        </div>
      </Card>
      <Card title="Pay and notes">
        <div className="space-y-4">
          <FieldGroup>
            <div>
              <ChoiceField label="Paid" value={data.payout_terms ?? ""} disabled={termsUnknown} onChange={(v) => set("payout_terms", v)} options={pairs(PAYOUT_TERMS, termsUnknown ? "Couldn't be checked" : "Not set")} />
              {termsUnknown && <p className="mt-1 text-xs text-muted-foreground">Their pay terms couldn't be read, so they are left as they are.</p>}
            </div>
            <div className="self-end pb-2"><Tick label="Bank details are held" hint="Keep the account number in your payments system, not here." checked={data.bank_captured} onChange={(v) => set("bank_captured", v)} /></div>
          </FieldGroup>
          <LongField label="Notes only admins see" value={data.notes ?? ""} onChange={(v) => set("notes", v)} />
        </div>
      </Card>
      {driverProfileId ? <DocumentsCard orgId={orgId} owner="driver" id={driverProfileId} slots={DRIVER_DOC_SLOTS} /> : <p className="text-[13px] text-muted-foreground">You can add their licence photos and other files once these details are saved.</p>}
      <SaveBar>
        {said.length > 0 && blank.length > 0 && <p role="alert" className="mb-2 text-[13px] font-semibold text-destructive">Add their {listText(blank, 5)} first.</p>}
        <SaveRow label={isNew ? "Add this driver" : "Save details"} changed={changed} saving={saving} disabled={!orgId} onSave={() => void save()} onUndo={() => { if (loaded.current) { setData(loaded.current); } setSaid([]); }} />
      </SaveBar>
    </Page>
  );
}
