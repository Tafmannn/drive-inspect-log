// Admin-only MOT Compliance V2 panel for a job: the stored decision with its evidence, the
// vehicle's MOT category, and the evidence-backed resolution of review-only results. The database
// decides everything shown here and refuses anything not allowed (no generic override exists).
import { useCallback, useEffect, useRef, useState } from "react";
import { ShieldCheck, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusPill } from "./VehicleComplianceCard";
import {
  fetchJobMotCompliance, resolveJobMotReview, setJobMotUseCategory, MOT_EVIDENCE_TYPES, MOT_USE_CATEGORIES,
  type MotUseCategoryValue,
} from "../api/motCompliance";
import {
  viewFromJobDecision, viewNotices, statusText, statusTone, decisionText, decisionTone, ukDisplayDate, ukTime,
  CATEGORY_LABEL, JURISDICTION_LABEL, canResolve, type MotView,
} from "../lib/motView";
import { todayInUk } from "@/lib/vehicleCompliance";

function Row({ label, value }: Readonly<{ label: string; value: string | null | undefined }>) {
  return <div className="min-w-0"><dt className="text-[11px] text-muted-foreground">{label}</dt><dd className="text-xs font-medium break-words">{value || "Not recorded"}</dd></div>;
}

export function JobMotCompliancePanel({ jobId, refreshKey = 0, canEdit = true, collapseClear = false }: Readonly<{ jobId: string; refreshKey?: number; collapseClear?: boolean; canEdit?: boolean }>) {
  const [raw, setRaw] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [resolving, setResolving] = useState(false);
  const [savingCategory, setSavingCategory] = useState(false);

  // Only the latest request may update state, and never after unmount: a slow response
  // must not overwrite a newer one (or touch a torn-down page).
  const requestSeq = useRef(0);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    const current = () => mounted.current && requestSeq.current === seq;
    setLoading(true); setError("");
    try { const next = await fetchJobMotCompliance(jobId); if (current()) setRaw(next); }
    catch (e) { if (current()) setError(e instanceof Error ? e.message : "Could not load MOT compliance."); }
    finally { if (current()) setLoading(false); }
  }, [jobId]);
  useEffect(() => { void load(); }, [load, refreshKey]);

  const view = viewFromJobDecision(raw);
  const notices = view ? viewNotices(view) : [];
  async function changeCategory(next: MotUseCategoryValue) {
    setSavingCategory(true); setError("");
    try { await setJobMotUseCategory(jobId, next); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not update the category."); }
    finally { setSavingCategory(false); }
  }

  // Keep server decisions mounted and surface all exceptions above the fold.
  if (collapseClear && view?.movementDecision === "allowed" &&
      (view.motStatus === "valid" || view.motStatus === "exempt") &&
      !view.needsRefresh && !notices.length && !error && !resolving && !savingCategory &&
      view.mode === "enforce") return null;

  // A warning must remain visible, but technical fields stay behind the status row.
  if (collapseClear && view && !error && !resolving && !savingCategory) {
    return <aside role="alert" className="rounded-xl border border-border bg-card p-3 space-y-1">
      <StatusPill tone={decisionTone(view)}>{decisionText(view)}</StatusPill>
      {view.mode === "shadow" && <p className="text-xs">Monitoring only — not yet enforced</p>}
      {notices.map(n => <p key={n.code ?? n.message} className={n.severity === "stop" ? "text-xs font-semibold text-destructive" : "text-xs"}>{n.message}</p>)}
      {view.needsRefresh && <p className="text-xs">Open the status row to refresh the vehicle check.</p>}
    </aside>;
  }
  return <section className="rounded-xl border border-border bg-card p-3 space-y-3 min-w-0" aria-label="MOT compliance (admin)">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-sm font-semibold flex items-center gap-2"><ShieldCheck className="h-4 w-4" aria-hidden="true" />MOT compliance</h2>
      <Button type="button" size="sm" variant="ghost" onClick={() => void load()} disabled={loading} aria-label="Reload MOT decision"><RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /></Button>
    </div>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    {loading && !view && <p role="status" className="text-xs text-muted-foreground">Loading MOT decision…</p>}
    {view && <>
      <div className="flex flex-wrap items-center gap-2">
        <StatusPill tone={statusTone(view)}>{statusText(view)}</StatusPill>
        <StatusPill tone={decisionTone(view)}>{decisionText(view)}</StatusPill>
        {view.mode === "shadow" && <span className="text-[11px] text-muted-foreground">Monitoring only — not yet enforced</span>}
      </div>
      {notices.length > 0 && <ul className="space-y-1.5">
        {notices.map(n => <li key={n.code ?? n.message} className={`text-xs ${n.severity === "stop" ? "font-semibold text-destructive" : n.severity === "review" ? "text-foreground" : "text-warning"}`}>{n.message}</li>)}
      </ul>}
      {view.needsRefresh && <p className="text-xs text-muted-foreground">Run a vehicle check on this job to record fresh evidence. Checks can be relied on for 24 hours.</p>}
      <dl className="grid grid-cols-2 gap-2">
        <Row label="Certificate expiry" value={ukDisplayDate(view.certificateExpiry)} />
        <Row label={view.motStatus === "exempt" ? "Axentra MOT cutoff (end of day)" : "Legal cover ends (end of day)"} value={ukDisplayDate(view.coverUntil)} />
        <Row label="First MOT due" value={ukDisplayDate(view.firstMotDueDate)} />
        <Row label="First registered" value={ukDisplayDate(view.firstRegistrationDate)} />
        <Row label="Source" value={view.source} />
        <Row label="Verified" value={ukTime(view.verifiedAt)} />
        <Row label="Jurisdiction" value={view.jurisdiction ? JURISDICTION_LABEL[view.jurisdiction] ?? view.jurisdiction : null} />
        <Row label="Rule version" value={typeof raw?.rule_version === "string" ? raw.rule_version : null} />
      </dl>
      <div className="space-y-1">
        <Label htmlFor={`mot-category-${jobId}`} className="text-xs">MOT category</Label>
        <select id={`mot-category-${jobId}`} className="w-full min-h-11 rounded-md border border-input bg-background px-3 text-sm"
          value={view.useCategory ?? "standard"} disabled={!canEdit || savingCategory}
          onChange={e => void changeCategory(e.target.value as MotUseCategoryValue)}>
          {MOT_USE_CATEGORIES.map(c => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
        </select>
        <p className="text-[11px] text-muted-foreground">Taxi licensing, ambulances and 9+ passenger seats cannot be seen by DVLA or DVSA. Anything other than standard needs admin review.</p>
      </div>
      {canEdit && canResolve(view) && <Button type="button" variant="outline" className="w-full min-h-11" onClick={() => setResolving(true)}>Resolve review with evidence</Button>}
    </>}
    {view && <ResolveMotDialog open={resolving} onOpenChange={setResolving} jobId={jobId} view={view} onResolved={next => { setRaw(next); setResolving(false); }} />}
  </section>;
}

export function ResolveMotDialog({ open, onOpenChange, jobId, view, onResolved }: Readonly<{
  open: boolean; onOpenChange: (open: boolean) => void; jobId: string; view: MotView; onResolved: (decision: Record<string, unknown>) => void;
}>) {
  const [evidenceType, setEvidenceType] = useState("");
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState("");
  const [coverUntil, setCoverUntil] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const today = todayInUk();
  const ready = !!evidenceType && reference.trim().length >= 3 && reason.trim().length >= 10 && !!coverUntil && coverUntil >= today;
  async function submit() {
    if (!ready || busy) return;
    setBusy(true); setError("");
    try { onResolved(await resolveJobMotReview({ jobId, evidenceType, reference, reason, coverUntil })); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not record the resolution."); }
    finally { setBusy(false); }
  }
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>Resolve MOT review</DialogTitle>
        <DialogDescription>Record the official evidence you checked. The resolution is permanently audited, applies only to these review reasons, and stops counting as soon as newer adverse evidence arrives.</DialogDescription>
      </DialogHeader>
      <ul className="list-disc pl-5 text-xs space-y-1">{viewNotices(view).filter(n => n.severity === "review").map(n => <li key={n.code ?? n.message}>{n.message}</li>)}</ul>
      <div className="space-y-3">
        <div className="space-y-1">
          <Label htmlFor="mot-evidence-type">Evidence type</Label>
          <select id="mot-evidence-type" className="w-full min-h-11 rounded-md border border-input bg-background px-3 text-sm" value={evidenceType} onChange={e => setEvidenceType(e.target.value)}>
            <option value="">Choose evidence…</option>
            {Object.entries(MOT_EVIDENCE_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div className="space-y-1"><Label htmlFor="mot-evidence-ref">Document reference</Label><Input id="mot-evidence-ref" value={reference} onChange={e => setReference(e.target.value)} placeholder="e.g. V5C document number" /></div>
        <div className="space-y-1"><Label htmlFor="mot-evidence-reason">What the evidence shows</Label><Textarea id="mot-evidence-reason" value={reason} onChange={e => setReason(e.target.value)} placeholder="At least 10 characters" /></div>
        <div className="space-y-1"><Label htmlFor="mot-evidence-cover">Evidence covers until (inclusive)</Label><Input id="mot-evidence-cover" type="date" min={today} value={coverUntil} onChange={e => setCoverUntil(e.target.value)} /></div>
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button type="button" disabled={!ready || busy} onClick={() => void submit()}>{busy ? "Recording…" : "Record resolution"}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
