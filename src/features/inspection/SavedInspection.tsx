import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FullScreenSignature } from "@/components/FullScreenSignature";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { clearSignerDraft, readSignatureDraft, signatureToFile } from "@/lib/signatureDraft";
import type { Inspection, JobWithRelations } from "@/lib/types";
import { toast } from "@/hooks/use-toast";

export function SavedInspection({ job, inspection: i }: Readonly<{ job: JobWithRelations; inspection: Inspection }>) {
  const { user, isAdmin, isSuperAdmin } = useAuth();
  const qc = useQueryClient();
  const key = `axentra.repair.${user?.id}.${i.id}.${i.updated_at}`;
  const [driver, setDriver] = useState(() => readSignatureDraft(key + ".driver"));
  const [customer, setCustomer] = useState(() => readSignatureDraft(key + ".customer"));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const needDriver = !i.driver_signature_url?.trim();
  const needCustomer = !i.customer_signature_url?.trim();
  const missing = needDriver || needCustomer;
  const resume = job.status === i.type + "_in_progress";
  const allowed = (job.status === "completed" ? isAdmin || isSuperAdmin :
    ["assigned","ready_for_pickup","pickup_in_progress","pickup_complete","in_transit",
      "delivery_in_progress","delivery_complete","pod_ready"].includes(job.status));
  const namesMissing = (needDriver && !i.inspected_by_name?.trim()) || (needCustomer && !i.customer_name?.trim());
  const ready = (!needDriver || driver) && (!needCustomer || customer);
  const stage = i.type === "delivery" ? "Delivery" : "Pickup";

  async function save() {
    if (lock.current || !ready || !user || !allowed || namesMissing) return;
    lock.current = true;
    setSaving(true);
    setError("");
    try {
      const batch = crypto.randomUUID();
      for (const [role, strokes] of [["driver", needDriver && driver], ["customer", needCustomer && customer]] as const) {
        if (!strokes) continue;
        const file = await signatureToFile(strokes, role + ".png");
        const path = `jobs/${job.id}/signatures/${i.type}/${i.id}/${batch}/${role}.png`;
        const upload = await supabase.storage.from("vehicle-signatures").upload(path, file, { upsert: false });
        if (upload.error) throw upload.error;
      }
      const result = await supabase.rpc("complete_missing_signatures", {
        p_job: job.id, p_inspection: i.id, p_version: i.updated_at, p_batch: batch,
        p_driver: needDriver, p_customer: needCustomer,
      });
      if (result.error) throw result.error;
      clearSignerDraft(key + ".driver");
      clearSignerDraft(key + ".customer");
      toast({ title: stage + " evidence saved" });
    } catch {
      setError("Save could not be confirmed. Check the connection and signer details, then retry. Your saved inspection is unchanged by failed uploads.");
    } finally {
      await qc.invalidateQueries();
      lock.current = false;
      setSaving(false);
    }
  }

  return <section className="rounded-xl border bg-card p-3 space-y-3 text-sm" aria-label={stage + " signatures"}>
    <h3 className="font-semibold">{stage} signatures</h3>
    <p>Driver · {needDriver ? "Missing" : "Recorded"}<br />Customer · {needCustomer ? "Missing" : "Recorded"}</p>
    {(missing || resume) && allowed && (namesMissing ?
      <p>Ask the office to verify the missing signer name before signing.</p> :
      <fieldset disabled={saving} className="space-y-3">
        <p>Keep the original report, photos and damage records. {missing && "Only the named people should sign."}</p>
        {needDriver && <div>Driver · {i.inspected_by_name}
          <FullScreenSignature signer="Driver" name={i.inspected_by_name ?? ""} value={driver}
            persistKey={key + ".driver"} onConfirm={setDriver} /></div>}
        {needCustomer && <div>Customer · {i.customer_name}
          <FullScreenSignature signer="Customer" name={i.customer_name ?? ""} value={customer}
            persistKey={key + ".customer"} onConfirm={setCustomer} /></div>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        <Button type="button" className="w-full min-h-11" disabled={!ready || saving} onClick={save}>
          {saving ? "Saving…" : resume ? "Confirm saved " + i.type : "Save missing signatures"}
        </Button>
      </fieldset>)}
  </section>;
}
