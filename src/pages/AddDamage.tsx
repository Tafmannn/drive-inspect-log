/**
 * Admin: add damage to a collection or delivery already submitted, on the same
 * vehicle diagram drivers use. Each damage saves to the job on "Save damage".
 */
import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { DetailSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { resolveBodyType } from "@/features/damage/bodyTypes";
import { DamageInspector } from "@/features/damage/components/DamageInspector";
import { damageLabel, savedDamageDescription, savedDamageLabel } from "@/features/damage/damageModel";
import { useCatalogueBodyType } from "@/features/damage/useCatalogueBodyType";
import { addDamage, removeDamage, submittedStages } from "@/features/jobs/lib/addedDamage";
import { prepareAddedPhoto } from "@/features/jobs/lib/missingPhotos";
import { useJob } from "@/hooks/useJobs";
import { useSafeBack } from "@/hooks/useSafeBack";
import { toast } from "@/hooks/use-toast";
import { invalidateForEvent } from "@/lib/mutationEvents";
import type { DamageItem, DamageItemDraft } from "@/lib/types";

export function AddDamage() {
  const { jobId = "", stage: stageType } = useParams();
  const goBack = useSafeBack(`/jobs/${jobId}`);
  const queryClient = useQueryClient();
  const { data: job, isLoading } = useJob(jobId);
  const catalogueBodyType = useCatalogueBodyType(
    (job as { catalogue_image_path?: string | null } | undefined)?.catalogue_image_path ?? null,
  );
  const [manualBody, setManualBody] = useState<string | null>(null);
  // The damage being saved; kept if the save fails so it can be tried again.
  const [unsaved, setUnsaved] = useState<DamageItemDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [removing, setRemoving] = useState<DamageItem | null>(null);
  const inFlight = useRef(false);

  const stage = job && job.status !== "cancelled" && job.status !== "aborted" ? submittedStages(job).find((s) => s.type === stageType) : undefined;
  const title = stage ? `Add ${stage.label.toLowerCase()} damage` : "Add damage";

  const save = async (draft: DamageItemDraft) => {
    if (!stage || inFlight.current) return;
    inFlight.current = true;
    setUnsaved(draft);
    setSaving(true);
    try {
      await addDamage(jobId, stage, draft);
      draft.photos?.forEach((p) => URL.revokeObjectURL(p.previewUrl));
      setUnsaved(null);
      toast({ title: `${stage.label} damage added.` });
    } catch {
      // `unsaved` stays, which shows the try-again panel.
    } finally {
      inFlight.current = false;
      setSaving(false);
      invalidateForEvent(queryClient, "evidence_resolved");
    }
  };

  const remove = async () => {
    if (!stage || !removing) return;
    try {
      await removeDamage(jobId, stage, removing);
      toast({ title: `${savedDamageLabel(removing).label} damage removed.` });
    } catch {
      toast({ title: "Not removed", description: "Check your connection and try again.", variant: "destructive" });
    } finally {
      invalidateForEvent(queryClient, "evidence_resolved");
    }
  };

  const body = () => {
    if (isLoading) return <DetailSkeleton sections={2} />;
    if (!job || !stage) {
      return <p className="py-16 text-center text-sm text-muted-foreground">Damage can be added here once this stage has been submitted.</p>;
    }
    if (unsaved) {
      return (
        <section className="space-y-4 rounded-3xl border bg-card p-6 text-center" aria-live="polite">
          <p className="font-semibold">{damageLabel(unsaved)}</p>
          {saving ? (
            <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Saving damage…</p>
          ) : (
            <>
              <p role="alert" className="text-sm text-destructive">This damage was not fully saved. Check your connection and try again.</p>
              <Button className="min-h-12 w-full" onClick={() => void save(unsaved)}>Try again</Button>
            </>
          )}
        </section>
      );
    }
    const collection = submittedStages(job).find((s) => s.type === "pickup");
    return (
      <DamageInspector
        inspectionType={stage.type}
        damages={[]}
        onDamagesChange={(updater) => { const [added] = updater([]); if (added) void save(added); }}
        bodyType={resolveBodyType({
          manual: manualBody, jobVehicleType: job.vehicle_type ?? null, catalogueBodyType,
          make: job.vehicle_make ?? null, model: job.vehicle_model ?? null,
        })}
        onChooseBodyType={setManualBody}
        noDamageConfirmed={false}
        onNoDamageConfirmedChange={() => {}}
        alreadyRecorded={job.damage_items.filter((d) => d.inspection_id === stage.inspection.id)}
        onRemoveRecorded={setRemoving}
        referenceDamages={job.damage_items.filter((d) => d.inspection_id === collection?.inspection.id)}
        preparePhoto={prepareAddedPhoto}
      />
    );
  };

  return (
    <div className="min-h-screen bg-background pb-24">
      <AppHeader title={title} subtitle={job?.vehicle_reg} showBack onBack={() => (unsaved && !saving ? setConfirmLeave(true) : goBack())} />
      <main className="mx-auto max-w-lg p-4 lg:max-w-5xl">{body()}</main>
      <ConfirmDialog
        open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} tone="danger"
        title="Remove this damage?"
        description={removing && `${savedDamageLabel(removing).label}: ${savedDamageDescription(removing)}. It and its photos will come off the job and the POD.`}
        confirmLabel="Remove damage" onConfirm={remove}
      />
      <ConfirmDialog
        open={confirmLeave} onOpenChange={setConfirmLeave} tone="danger"
        title="Leave without saving?" description="This damage has not been fully saved to the job."
        confirmLabel="Leave" onConfirm={goBack}
      />
    </div>
  );
}
