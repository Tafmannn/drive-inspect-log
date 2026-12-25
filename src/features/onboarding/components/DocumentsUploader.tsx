/**
 * DocumentsUploader — generic file uploader for onboarding_documents.
 *
 * Stores files in the `onboarding-docs` bucket under
 *   {orgId}/{relatedType}/{relatedId}/{timestamp}-{name}
 * and registers them in the onboarding_documents table.
 */
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Loader2, Upload, FileText, Trash2, ExternalLink } from "lucide-react";
import { useOnboardingDocuments, type DocumentOwner, type DocumentSlot } from "../hooks/useOnboardingDocuments";

export type { DocumentSlot };

interface Props {
  orgId: string;
  relatedType: DocumentOwner;
  relatedId: string;
  slots: DocumentSlot[];
}

export function DocumentsUploader({ orgId, relatedType, relatedId, slots }: Props) {
  const { docs, loading, uploadingType, handleFile, setExpiry, remove } = useOnboardingDocuments(orgId, relatedType, relatedId);

  if (loading) {
    return (
      <div className="flex justify-center py-6">
        <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {slots.map(slot => {
        const slotDocs = docs.filter(d => d.document_type === slot.documentType);
        const isUploading = uploadingType === slot.documentType;
        return (
          <div key={slot.documentType} className="rounded-lg border border-border p-3 space-y-2">
            <div className="flex items-center justify-between">
              <Label className="text-sm font-semibold flex items-center gap-2">
                {slot.label}
                {slot.required && <Badge variant="secondary" className="text-[10px]">Required</Badge>}
              </Label>
              <label className="inline-flex">
                <input
                  type="file"
                  className="hidden"
                  onChange={e => {
                    const f = e.target.files?.[0];
                    if (f) handleFile(slot, f);
                    e.currentTarget.value = "";
                  }}
                  disabled={isUploading}
                />
                <span className={
                  "inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-md border border-border " +
                  "cursor-pointer hover:bg-accent " + (isUploading ? "opacity-60 pointer-events-none" : "")
                }>
                  {isUploading
                    ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    : <Upload className="w-3.5 h-3.5" />}
                  Upload
                </span>
              </label>
            </div>

            {slotDocs.length === 0 ? (
              <p className="text-xs text-muted-foreground">No file uploaded.</p>
            ) : (
              <ul className="space-y-1.5">
                {slotDocs.map(d => (
                  <li key={d.id} className="flex items-center gap-2 text-xs">
                    <FileText className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
                    <a
                      href={d.file_url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex-1 min-w-0 truncate underline decoration-dotted underline-offset-2"
                    >
                      {d.file_name}
                    </a>
                    {slot.needsExpiry && (
                      <Input
                        type="date"
                        value={d.expires_at ?? ""}
                        onChange={e => setExpiry(d.id, e.target.value)}
                        className="h-7 w-[130px] text-xs"
                      />
                    )}
                    <a href={d.file_url} target="_blank" rel="noreferrer" className="text-muted-foreground hover:text-foreground">
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={() => remove(d.id)}
                      className="text-muted-foreground hover:text-destructive"
                      aria-label="Remove document"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}
