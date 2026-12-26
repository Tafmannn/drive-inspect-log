/**
 * The files kept with a driver, a customer or an organisation. Shared by the
 * touch uploader and the desktop documents card.
 */
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";

export type DocumentOwner = "driver" | "client" | "organisation";
export interface DocumentSlot {
  documentType: string;
  label: string;
  required?: boolean;
  needsExpiry?: boolean;
}

export interface DocRow {
  id: string;
  document_type: string;
  file_name: string;
  file_url: string;
  expires_at: string | null;
}

export function useOnboardingDocuments(orgId: string, relatedType: DocumentOwner, relatedId: string) {
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [uploadingType, setUploadingType] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("onboarding_documents")
      .select("id, document_type, file_name, file_url, expires_at")
      .eq("related_type", relatedType)
      .eq("related_id", relatedId)
      .order("created_at", { ascending: false });
    setFailed(!!error);
    if (error) {
      toast({ title: "Could not load documents", description: error.message, variant: "destructive" });
    } else {
      setDocs((data as DocRow[]) ?? []);
    }
    setLoading(false);
  }, [relatedType, relatedId]);

  useEffect(() => { void load(); }, [load]);

  const handleFile = async (slot: DocumentSlot, file: File) => {
    setUploadingType(slot.documentType);
    try {
      const safeName = file.name.replace(/[^\w.-]+/g, "_");
      const path = `${orgId}/${relatedType}/${relatedId}/${Date.now()}-${safeName}`;
      const { error: upErr } = await supabase.storage
        .from("onboarding-docs")
        .upload(path, file, { upsert: false, contentType: file.type || undefined });
      if (upErr) throw upErr;

      const { data: urlData } = supabase.storage
        .from("onboarding-docs")
        .getPublicUrl(path);

      const { error: insErr } = await supabase
        .from("onboarding_documents")
        .insert({
          org_id: orgId,
          related_type: relatedType,
          related_id: relatedId,
          document_type: slot.documentType,
          file_name: safeName,
          file_url: urlData?.publicUrl || path,
        });
      if (insErr) throw insErr;
      toast({ title: "Document uploaded", variant: "success" });
      await load();
    } catch (e) {
      toast({ title: "Upload failed", description: String((e as Error).message ?? e), variant: "destructive" });
    } finally {
      setUploadingType(null);
    }
  };

  const setExpiry = async (docId: string, value: string) => {
    const { error } = await supabase
      .from("onboarding_documents")
      .update({ expires_at: value || null })
      .eq("id", docId);
    if (error) {
      toast({ title: "Could not save expiry", description: error.message, variant: "destructive" });
      return;
    }
    setDocs(d => d.map(x => x.id === docId ? { ...x, expires_at: value || null } : x));
  };

  const remove = async (docId: string) => {
    const { error } = await supabase.from("onboarding_documents").delete().eq("id", docId);
    if (error) {
      toast({ title: "Could not remove", description: error.message, variant: "destructive" });
      return;
    }
    setDocs(d => d.filter(x => x.id !== docId));
  };

  return { docs, loading, failed, uploadingType, load, handleFile, setExpiry, remove };
}
