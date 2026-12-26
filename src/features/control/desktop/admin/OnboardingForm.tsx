/** One driver's onboarding form: what they told you, their photos, and the decision. */
import { useRef, useState } from "react";
import { ArrowLeft, Camera, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmActionWithInput } from "@/features/users/components/ConfirmAction";
import { EMPLOYMENT_TYPES } from "@/lib/driverProfileConstants";
import { cn } from "@/lib/utils";
import { Fact, Facts, quiet, small, Suggestion } from "../JobAdvice";
import { Act, Card } from "../job/parts";
import { inSentence } from "../jobs/jobLines";
import { Failed, Loading, Page, PanelLoading, PanelSection } from "../platform/parts";
import { useToday } from "../platform/usePlatform";
import { dayText } from "../platform/when";
import { ChoiceField, Field, FieldGroup, LongField, SaveRow } from "./fields";
import { assessForm, canEditForm, missingText, type FormLine, type Photo, type PhotoKey } from "./onboarding";
import { useOnboardingForm } from "./useOnboardingForm";

type Form = ReturnType<typeof useOnboardingForm>;

/** A saved photo, or an empty frame. One whose link has stopped working says so, since it is not missing. */
export function PhotoFrame({ photo, className }: { photo: Photo; className?: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  const shape = cn("w-full rounded-[10px] border", photo.key === "headshot" ? "aspect-square" : "aspect-[8/5]", className);
  if (photo.url && broken !== photo.url) return <img src={photo.url} alt={photo.label} onError={() => setBroken(photo.url)} className={cn(shape, "bg-muted object-cover")} />;
  return (
    <span className={cn(shape, "grid place-items-center bg-muted p-2 text-center text-xs text-muted-foreground")}>
      {photo.url ? "Saved, but it can't be shown right now" : <Camera aria-hidden className="h-5 w-5" />}
    </span>
  );
}

function Photos({ line, form }: { line: FormLine; form: Form }) {
  const picker = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<PhotoKey | null>(null);
  const uploading = form.upload.isPending ? form.upload.variables?.photo : null;
  return (
    <Card title="Photos">
      <div className="grid grid-cols-[4fr_5fr_5fr] items-end gap-4">
        {line.photos.map((p) => (
          <div key={p.key} className="min-w-0 space-y-2">
            <PhotoFrame photo={p} />
            <div className="text-[13px] leading-[18px]"><p className="font-semibold">{p.label}</p><p className={p.url ? "text-success" : p.needed ? "text-destructive" : "text-muted-foreground"}>{p.url ? "Added" : p.needed ? "Needed" : "Optional"}</p></div>
            <Button type="button" size="sm" variant="outline" className={quiet} disabled={form.busy} aria-label={`${p.url ? "Replace" : "Add"} ${p.label.toLowerCase()}`} onClick={() => { setPhoto(p.key); picker.current?.click(); }}>
              {uploading === p.key && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}{p.url ? "Replace" : "Add photo"}
            </Button>
          </div>
        ))}
      </div>
      <input ref={picker} type="file" accept="image/*" aria-label="Choose a photo" tabIndex={-1} className="hidden" onChange={(e) => { const file = e.target.files?.[0]; if (file && photo) { form.upload.mutate({ photo, file }); } e.target.value = ""; }} />
    </Card>
  );
}

/** Approve or turn down, with a note. Both ask first, because the form can't be changed afterwards. */
export function Decide({ line, decide, busy, unsaved }: { line: FormLine; decide: Form["decide"]; busy: boolean; unsaved?: boolean }) {
  const [note, setNote] = useState("");
  const send = (approve: boolean) => { decide.mutate({ approve, note }); setNote(""); };
  const ask = { inputLabel: "Note (optional)", inputValue: note, onInputChange: setNote };
  return (
    <>
      <ConfirmActionWithInput
        {...ask} title={`Approve ${line.name}?`} confirm="Approve" onConfirm={() => send(true)}
        description={`${line.missing.length ? `Still missing: ${missingText(line.missing)}. ` : ""}If they have an account with this email, the app opens up to them. The form can't be changed afterwards.`}
        trigger={<Button size="sm" className={small} disabled={busy || unsaved}>Approve</Button>}
      />
      <ConfirmActionWithInput
        {...ask} title={`Turn ${line.name} down?`} confirm="Turn down" onConfirm={() => send(false)}
        description="The app won't show them any jobs. The form can't be changed afterwards."
        trigger={<Button size="sm" variant="outline" className={`${quiet} text-destructive hover:text-destructive`} disabled={busy || unsaved}>Turn down</Button>}
      />
    </>
  );
}

function StatusPanel({ line, form, today }: { line: FormLine; form: Form; today: string }) {
  const { record, status } = line;
  const later = form.changed ? "Save your changes first." : undefined;
  return (
    <>
      <PanelSection>
        <h3 className="text-[15px] font-semibold leading-5">{line.need?.headline ?? line.statusText}</h3>
        <Facts>{line.facts.map((f) => <Fact key={f.text} tone={f.tone}>{f.text}</Fact>)}</Facts>
        {status === "draft" && (line.missing.length
          ? <Suggestion title={`Add ${missingText(line.missing)}`} reason="Use the Photos card on this page. You can still send the form for checking without them."><Act disabled={form.busy || form.changed} onClick={() => form.send.mutate()}>Send for checking</Act></Suggestion>
          : <Suggestion title="Send it for checking" reason={later ?? "It then waits here for an admin to approve it."}><Act main disabled={form.busy || form.changed} onClick={() => form.send.mutate()}>Send for checking</Act></Suggestion>)}
        {status === "pending_review" && (
          <Suggestion title={line.missing.length ? "Add the missing photos, then approve" : "Look at the photos, then approve"} reason={later ?? line.waiting}><Decide line={line} decide={form.decide} busy={form.busy} unsaved={form.changed} /></Suggestion>
        )}
      </PanelSection>
      {record.review_notes && <PanelSection title="Note"><p className="whitespace-pre-line break-words text-[13px] leading-[18px]">{record.review_notes}</p></PanelSection>}
      <PanelSection><p className="text-[13px] leading-[18px] text-muted-foreground">Started {inSentence(dayText(record.created_at, today))}, last changed {inSentence(dayText(record.updated_at, today))}.</p></PanelSection>
    </>
  );
}

export function OnboardingForm({ id, emails, onBack, onCreated }: { id: string | null; emails: ReadonlySet<string> | null; onBack: () => void; onCreated: (id: string) => void }) {
  const { today } = useToday();
  const form = useOnboardingForm(id, onCreated);
  const { record, detail } = form;
  const back = <Act onClick={onBack}><ArrowLeft aria-hidden className="h-3.5 w-3.5" />All onboarding</Act>;
  if (id && !record) return detail.isError
    ? <Page title="Driver onboarding" tools={back}><Failed noun="this form" retry={detail.refetch} /></Page>
    : <Page title="Driver onboarding" tools={back} panelLabel="Decision" panel={<PanelLoading />}><Loading rows={5} /></Page>;

  const line = record && assessForm(record, today, emails);
  const locked = !!record && !canEditForm(record.status);
  const field = (key: string, label: string, type?: string, required?: boolean) => <Field label={label} type={type} required={required} value={form.form[key]} disabled={locked} onChange={(v) => form.set(key, v)} />;
  return (
    <Page
      title={line?.name ?? "New driver form"} detail={line ? line.statusText : "Start with what you know. You can add photos once it is saved."} tools={back}
      panelLabel={line ? "Decision" : undefined} panel={line && <StatusPanel line={line} form={form} today={today} />}
    >
      {line && <Photos line={line} form={form} />}
      <Card title="Details">
        <div className="space-y-4">
          {locked && <p className="text-[13px] leading-[18px] text-muted-foreground">This form has been decided, so its details can't be changed.</p>}
          <FieldGroup>
            {field("full_name", "Full name", undefined, true)}{field("display_name", "Name shown in the app")}
            {field("phone", "Phone", "tel")}{field("email", "Email", "email")}
            <ChoiceField label="Employment" value={form.form.employment_type} disabled={locked} onChange={(v) => form.set("employment_type", v)} options={EMPLOYMENT_TYPES.map((t) => [t.value, t.label] as const)} />
            {field("trade_plate_number", "Trade plate")}{field("licence_expiry", "Licence ends", "date")}
          </FieldGroup>
          <LongField label="Notes" value={form.form.notes} disabled={locked} onChange={(v) => form.set("notes", v)} />
          {!locked && <SaveRow label={id ? "Save details" : "Start this form"} changed={form.changed} saving={form.save.isPending} disabled={form.busy || !form.form.full_name.trim()} onSave={() => form.save.mutate()} onUndo={form.undo} />}
        </div>
      </Card>
    </Page>
  );
}
