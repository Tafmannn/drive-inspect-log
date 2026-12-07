import { CheckCircle2, Pencil, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { WORKSPACE_SECTIONS, type WorkspaceSection } from "./JobFormWorkspace";

type Detail = readonly [string, string | undefined];
type ReviewDetails = Record<WorkspaceSection, readonly Detail[]>;

function ReviewSection({ section, details, onEdit }: Readonly<{
  section: (typeof WORKSPACE_SECTIONS)[number];
  details: readonly Detail[];
  onEdit: (id: WorkspaceSection) => void;
}>) {
  const Icon = section.icon;
  return <section className="rounded-xl border bg-card p-3 space-y-3">
    <div className="flex items-center gap-2">
      <Icon className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
      <h3 className="flex-1 font-semibold">{section.title}</h3>
      <Button type="button" variant="ghost" size="sm" className="min-h-11" onClick={() => onEdit(section.id)} aria-label={`Edit ${section.title}`}><Pencil className="h-4 w-4 mr-1" /> Edit</Button>
    </div>
    <dl className="grid gap-2">
      {details.map(([label, value]) => <div key={label} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)] gap-2 text-sm">
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="font-medium break-words whitespace-pre-wrap text-right">{value?.trim() || "Not set"}</dd>
      </div>)}
    </dl>
  </section>;
}

export function BookingFinalReview({ details, vehicleStatus, ready, confirmed, onConfirm, onEdit, isEdit }: Readonly<{
  details: ReviewDetails;
  vehicleStatus: ReactNode;
  ready: boolean;
  confirmed: boolean;
  onConfirm: (checked: boolean) => void;
  onEdit: (id: WorkspaceSection) => void;
  isEdit: boolean;
}>) {
  return <section aria-label="Final booking review" className="space-y-3">
    <div className="rounded-xl border bg-card p-4 space-y-1">
      <div className="flex items-center gap-2 text-primary"><ShieldCheck className="h-5 w-5" /><span className="text-xs font-semibold uppercase tracking-wider">Final step · 5 of 5</span></div>
      <h2 className="text-xl font-semibold">Review job details</h2>
      <p className="text-sm text-muted-foreground">{isEdit ? "Confirm the details before updating this job." : "Nothing has been created yet. Check every detail before creating the job."}</p>
      <p className="flex items-center gap-1 text-sm font-medium"><CheckCircle2 className={`h-4 w-4 ${ready ? "text-success" : "text-muted-foreground"}`} />{ready ? "All four sections reviewed" : "Some sections need review"}</p>
    </div>
    {WORKSPACE_SECTIONS.map(section => <div key={section.id} className="space-y-2">
      <ReviewSection section={section} details={details[section.id]} onEdit={onEdit} />
      {section.id === "vehicle" && vehicleStatus}
    </div>)}
    <div className="rounded-xl border bg-card p-4 space-y-2">
      <label className="flex items-start gap-3 min-h-11 cursor-pointer text-sm font-medium">
        <Checkbox disabled={!ready} checked={confirmed} onCheckedChange={checked => onConfirm(checked === true)} className="mt-0.5" />
        <span>I confirm that I have reviewed the job details and any outstanding optional items.</span>
      </label>
      {!isEdit && <p className="text-xs text-muted-foreground">Creating the job makes it available to operations. If a price or driver is not set, it must be dealt with separately. A booking is not permission to drive.</p>}
    </div>
  </section>;
}
