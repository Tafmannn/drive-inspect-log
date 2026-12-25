/** One onboarding form while it is being filled in, and the changes that can be made to it. */
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@/hooks/use-toast";
import { invalidateForEvent } from "@/lib/mutationEvents";
import { createOnboarding, getOnboarding, reviewOnboarding, updateOnboarding, uploadOnboardingDoc, type OnboardingRecord } from "@/lib/onboardingApi";
import type { PhotoKey } from "./onboarding";

export const formOf = (r?: OnboardingRecord | null): Record<string, string> => ({
  full_name: r?.full_name ?? "", display_name: r?.display_name ?? "", phone: r?.phone ?? "", email: r?.email ?? "",
  employment_type: r?.employment_type ?? "contractor", trade_plate_number: r?.trade_plate_number ?? "", licence_expiry: r?.licence_expiry ?? "", notes: r?.notes ?? "",
});

/** Anything left blank is saved as none. The database refuses an empty date. */
const toSave = (form: Record<string, string>) => Object.fromEntries(Object.entries(form).map(([key, value]) => [key, value.trim() || null]));
const failed = (title: string) => (error: unknown) => { toast({ title, description: error instanceof Error ? error.message : undefined, variant: "destructive" }); };

export function useDecide(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ approve, note }: { approve: boolean; note: string }) => reviewOnboarding(id, approve ? "approved" : "rejected", note.trim() || undefined),
    onSuccess: (_r, { approve }) => { void invalidateForEvent(qc, "onboarding_review_changed"); toast({ title: approve ? "Approved" : "Turned down" }); }, onError: failed("That didn't go through"),
  });
}

/** `id` is null while a new form is being started. */
export function useOnboardingForm(id: string | null, onCreated: (id: string) => void) {
  const qc = useQueryClient();
  const detail = useQuery({ queryKey: ["admin-onboarding-detail", id], queryFn: () => getOnboarding(id!), enabled: !!id });
  const record = detail.data ?? null;
  const [form, setForm] = useState(() => formOf());
  // Refilled only when what is saved changes, so adding a photo does not throw away what is being typed.
  const saved = JSON.stringify(formOf(record));
  useEffect(() => { setForm(JSON.parse(saved)); }, [saved]);
  const refresh = () => invalidateForEvent(qc, "onboarding_review_changed");

  const save = useMutation({
    mutationFn: () => (id ? updateOnboarding(id, toSave(form) as Partial<OnboardingRecord>) : createOnboarding(toSave(form) as unknown as Parameters<typeof createOnboarding>[0])),
    onSuccess: (r) => { void refresh(); toast({ title: id ? "Saved" : "Form started" }); if (!id) onCreated(r.id); },
    onError: failed("That didn't save"),
  });
  const send = useMutation({
    mutationFn: () => updateOnboarding(id!, { status: "pending_review" }),
    onSuccess: () => { void refresh(); toast({ title: "Ready to check" }); }, onError: failed("That didn't go through"),
  });
  const decide = useDecide(id ?? "");
  const upload = useMutation({
    mutationFn: ({ photo, file }: { photo: PhotoKey; file: File }) => uploadOnboardingDoc(id!, photo, file),
    onSuccess: () => { void refresh(); toast({ title: "Photo added" }); }, onError: failed("The photo didn't upload"),
  });
  return {
    detail, record, form, set: (key: string, value: string) => setForm((f) => ({ ...f, [key]: value })), undo: () => setForm(JSON.parse(saved)),
    changed: JSON.stringify(form) !== saved, save, send, decide, upload, busy: [save, send, decide, upload].some((m) => m.isPending),
  };
}
