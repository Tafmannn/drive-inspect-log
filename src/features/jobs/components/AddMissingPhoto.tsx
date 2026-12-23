/** Admin: add a standard photo missing from a submitted inspection. */
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ImagePlus, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/use-toast";
import { invalidateForEvent } from "@/lib/mutationEvents";
import { addMissingPhoto, findMissingPhotos, prepareAddedPhoto, type MissingPhoto } from "@/features/jobs/lib/missingPhotos";

interface Props {
  readonly job: Parameters<typeof findMissingPhotos>[0] & { id: string; vehicle_reg?: string | null };
}

export function AddMissingPhoto({ job }: Props) {
  const [open, setOpen] = useState(false);
  const missing = findMissingPhotos(job);
  return (
    <>
      <p className="text-sm text-muted-foreground">
        Missing: {missing.map((m) => `${m.stageLabel} ${m.label.toLowerCase()}`).join(", ")}
      </p>
      <Button type="button" variant="outline" className="min-h-11 w-full gap-2" onClick={() => setOpen(true)}>
        <ImagePlus className="h-4 w-4" /> Add missing photo
      </Button>
      {open && <AddDialog job={job} missing={missing} onClose={() => setOpen(false)} />}
    </>
  );
}

function AddDialog({ job, missing, onClose }: Props & { readonly missing: MissingPhoto[]; readonly onClose: () => void }) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [key, setKey] = useState(missing.length === 1 ? missing[0].key : "");
  const [photo, setPhoto] = useState<{ file: File; url: string; id: string } | null>(null);
  const [busy, setBusy] = useState<"preparing" | "saving" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const target = missing.find((m) => m.key === key);

  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url); }, [photo]);

  const pick = async (file: File) => {
    setBusy("preparing");
    setError(null);
    try {
      const ready = await prepareAddedPhoto(file);
      setPhoto({ file: ready, url: URL.createObjectURL(ready), id: crypto.randomUUID() });
    } catch (e) {
      setPhoto(null);
      setError(e instanceof Error ? e.message : "That photo could not be opened.");
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!target || !photo || saving.current) return;
    saving.current = true;
    setBusy("saving");
    setError(null);
    try {
      await addMissingPhoto(job.id, target, photo.file, photo.id);
      toast({ title: `${target.label} photo added.` });
      invalidateForEvent(queryClient, "evidence_resolved");
      onClose();
    } catch {
      setError("The photo was not saved. Check your connection and try again.");
      setBusy(null);
    } finally {
      saving.current = false;
    }
  };

  return (
    <Dialog open onOpenChange={(next) => { if (!next && busy !== "saving") onClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Add missing photo</DialogTitle>
          <DialogDescription>{job.vehicle_reg}. Check the photo shows this vehicle.</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="missing-photo-type">Which photo?</Label>
          <select
            id="missing-photo-type"
            className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-base"
            value={key}
            disabled={busy === "saving"}
            onChange={(e) => setKey(e.target.value)}
          >
            <option value="">Select photo</option>
            {missing.map((m) => <option key={m.key} value={m.key}>{m.stageLabel}: {m.label}</option>)}
          </select>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className="hidden"
          aria-label="Photo file"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void pick(file);
          }}
        />
        {photo && <img src={photo.url} alt="Selected" className="max-h-64 w-full rounded-xl border object-contain" />}
        <Button type="button" variant="outline" className="min-h-11" disabled={busy !== null} onClick={() => inputRef.current?.click()}>
          {busy === "preparing" ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {photo ? "Choose a different photo" : "Choose photo"}
        </Button>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="button" className="min-h-11" disabled={!target || !photo || busy !== null} onClick={() => void save()}>
          {busy === "saving" ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : "Save photo"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
