/** Admin: add damage photos to a collection or delivery already submitted. */
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ImagePlus, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { invalidateForEvent } from "@/lib/mutationEvents";
import { DAMAGE_TYPES, SEVERITIES, SEVERITY_LABELS, type Severity } from "@/features/damage/damageModel";
import { OTHER_PANEL_ID, PANELS, ukSide } from "@/features/damage/panels";
import { prepareAddedPhoto } from "@/features/jobs/lib/missingPhotos";
import { addDamage, submittedStages, type AddedPhoto, type DamageStage } from "@/features/jobs/lib/addedDamage";

interface Props {
  readonly job: Parameters<typeof submittedStages>[0] & { id: string; vehicle_reg?: string | null };
}

const PANEL_OPTIONS = Object.values(PANELS)
  .filter((p) => p.id !== OTHER_PANEL_ID)
  .sort((a, b) => a.label.localeCompare(b.label));
const SELECT = "min-h-11 w-full rounded-md border border-input bg-background px-3 text-base";

export function AddDamagePhotos({ job }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" className="min-h-11 w-full gap-2" onClick={() => setOpen(true)}>
        <ImagePlus className="h-4 w-4" /> Add damage photos
      </Button>
      {open && <AddDialog job={job} stages={submittedStages(job)} onClose={() => setOpen(false)} />}
    </>
  );
}

type Shown = AddedPhoto & { url: string };

function AddDialog({ job, stages, onClose }: Props & { readonly stages: DamageStage[]; readonly onClose: () => void }) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const damageId = useRef(crypto.randomUUID());
  const saving = useRef(false);
  const urls = useRef<string[]>([]);
  const [stageType, setStageType] = useState(stages.length === 1 ? stages[0].type : "");
  const [photos, setPhotos] = useState<Shown[]>([]);
  const [panelId, setPanelId] = useState("");
  const [types, setTypes] = useState<string[]>([]);
  const [severity, setSeverity] = useState<Severity | "">("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState<"preparing" | "saving" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Once a save has started, the stage and photos are fixed so a retry finishes the same damage.
  const [started, setStarted] = useState(false);
  const stage = stages.find((s) => s.type === stageType);
  const locked = busy !== null || started;

  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const pick = async (files: File[]) => {
    setBusy("preparing");
    setError(null);
    for (const file of files) {
      try {
        const ready = await prepareAddedPhoto(file);
        const url = URL.createObjectURL(ready);
        urls.current.push(url);
        setPhotos((prev) => [...prev, { id: crypto.randomUUID(), file: ready, url }]);
      } catch (e) {
        setError(e instanceof Error ? e.message : "One of those photos could not be opened.");
      }
    }
    setBusy(null);
  };

  const save = async () => {
    if (!stage || !photos.length || saving.current) return;
    saving.current = true;
    setStarted(true);
    setBusy("saving");
    setError(null);
    try {
      await addDamage(job.id, stage, {
        tempId: damageId.current, x: 0, y: 0, area: "", location: "", item: "",
        panelId: panelId || null, damageTypes: types, severity: severity || null, notes: notes.trim(),
      }, photos, damageId.current);
      toast({ title: `${stage.label} damage added.` });
      invalidateForEvent(queryClient, "evidence_resolved");
      onClose();
    } catch {
      setError("The damage was not fully saved. Check your connection and tap Save again.");
      setBusy(null);
    } finally {
      saving.current = false;
    }
  };

  return (
    <Dialog open onOpenChange={(next) => { if (!next && busy !== "saving") onClose(); }}>
      <DialogContent className="max-h-[90dvh] max-w-sm overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add damage photos</DialogTitle>
          <DialogDescription>{job.vehicle_reg}. Add each damaged area separately.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="damage-stage">When was it found?</Label>
          <select id="damage-stage" className={SELECT} value={stageType} disabled={locked} onChange={(e) => setStageType(e.target.value)}>
            <option value="">Select stage</option>
            {stages.map((s) => <option key={s.type} value={s.type}>{s.label}</option>)}
          </select>
        </div>
        <input
          ref={inputRef} type="file" accept="image/*" multiple className="hidden" aria-label="Damage photo files"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            if (files.length) void pick(files);
          }}
        />
        {photos.length > 0 && (
          <div className="grid grid-cols-3 gap-2">
            {photos.map((p, i) => (
              <div key={p.id} className="relative aspect-square overflow-hidden rounded-xl border bg-muted">
                <img src={p.url} alt={`Damage ${i + 1}`} className="h-full w-full object-cover" />
                {!locked && (
                  <button
                    type="button" aria-label={`Remove photo ${i + 1}`}
                    className="absolute right-0 top-0 flex h-11 w-11 items-start justify-end p-1"
                    onClick={() => setPhotos((prev) => prev.filter((x) => x.id !== p.id))}
                  >
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-background text-foreground shadow"><X className="h-4 w-4" /></span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
        <Button type="button" variant="outline" className="min-h-11" disabled={locked} onClick={() => inputRef.current?.click()}>
          {busy === "preparing" && <Loader2 className="h-4 w-4 animate-spin" />}
          {photos.length ? "Add more photos" : "Choose photos"}
        </Button>
        <div className="space-y-1.5">
          <Label htmlFor="damage-panel">Where is it? (optional)</Label>
          <select id="damage-panel" className={SELECT} value={panelId} disabled={busy === "saving"} onChange={(e) => setPanelId(e.target.value)}>
            <option value="">Not given</option>
            {PANEL_OPTIONS.map((p) => (
              <option key={p.id} value={p.id}>{p.label}{ukSide(p.id) ? ` (${ukSide(p.id)!.toLowerCase()})` : ""}</option>
            ))}
          </select>
        </div>
        <fieldset disabled={busy === "saving"}>
          <legend className="mb-1.5 text-sm font-medium">Damage type (optional)</legend>
          <div className="flex flex-wrap gap-2">
            {DAMAGE_TYPES.map((t) => {
              const on = types.includes(t);
              return (
                <button
                  key={t} type="button" aria-pressed={on}
                  onClick={() => setTypes((prev) => (on ? prev.filter((x) => x !== t) : [...prev, t]))}
                  className={cn("min-h-11 rounded-full border px-3.5 text-sm font-medium", on ? "border-primary bg-primary text-primary-foreground" : "bg-card")}
                >
                  {t}
                </button>
              );
            })}
          </div>
        </fieldset>
        <div className="space-y-1.5">
          <Label htmlFor="damage-severity">Severity (optional)</Label>
          <select id="damage-severity" className={SELECT} value={severity} disabled={busy === "saving"} onChange={(e) => setSeverity(e.target.value as Severity | "")}>
            <option value="">Not given</option>
            {SEVERITIES.map((s) => <option key={s} value={s}>{SEVERITY_LABELS[s]}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="damage-notes">Notes (optional)</Label>
          <Textarea id="damage-notes" rows={2} className="text-base" value={notes} disabled={busy === "saving"} onChange={(e) => setNotes(e.target.value)} />
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="button" className="min-h-11" disabled={!stage || !photos.length || busy !== null} onClick={() => void save()}>
          {busy === "saving" ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : "Save damage"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
