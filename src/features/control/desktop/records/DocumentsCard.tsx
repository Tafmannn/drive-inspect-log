/** The files kept with a driver, a customer or an organisation: what is needed, what is in, and when it runs out. */
import { useRef, useState } from "react";
import { FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { ConfirmAction } from "@/features/users/components/ConfirmAction";
import { useOnboardingDocuments, type DocumentOwner, type DocumentSlot } from "@/features/onboarding/hooks/useOnboardingDocuments";
import { quiet } from "../JobAdvice";
import { Card, textLink } from "../job/parts";
import { ListLoadError } from "@/components/ListLoadError";
import { openDocument } from "./openDocument";

/** "Driving licence (front)" is the slot's own name; anything saved under another type keeps a readable one. */
const typeText = (type: string, slots: DocumentSlot[]) => slots.find((s) => s.documentType === type)?.label ?? type.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

export function DocumentsCard({ orgId, owner, id, slots, title = "Documents" }: { orgId: string; owner: DocumentOwner; id: string; slots: DocumentSlot[]; title?: string }) {
  const { docs, loading, failed, load, uploadingType, handleFile, setExpiry, remove } = useOnboardingDocuments(orgId, owner, id);
  const picker = useRef<HTMLInputElement>(null);
  const [slot, setSlot] = useState<DocumentSlot | null>(null);
  const extra = [...new Set(docs.map((d) => d.document_type))].filter((t) => !slots.some((s) => s.documentType === t)).map((t) => ({ documentType: t, label: typeText(t, slots) }));
  if (failed) return <Card title={title}><ListLoadError noun="documents" onRetry={load} /></Card>;
  return (
    <Card title={title}>
      {loading ? <p className="text-[13px] text-muted-foreground">Loading documents</p> : (
        <ul className="-my-1 divide-y">
          {[...slots, ...extra].map((s: DocumentSlot) => {
            const files = docs.filter((d) => d.document_type === s.documentType);
            const busy = uploadingType === s.documentType;
            return (
              <li key={s.documentType} className="flex items-start justify-between gap-4 py-2.5 text-[13px] leading-[18px]">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{s.label}</p>
                  {!files.length && <p className={s.required ? "text-destructive" : "text-muted-foreground"}>{s.required ? "Needed" : "Not added"}</p>}
                  {files.map((d) => (
                    <div key={d.id} className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <button type="button" className={`${textLink} inline-flex min-w-0 max-w-full items-start gap-1.5 text-left`} onClick={() => void openDocument(d.file_url)}>
                        <FileText aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span className="min-w-0 break-all">{d.file_name}</span>
                      </button>
                      {s.needsExpiry && (
                        <span className="flex items-center gap-1.5 text-muted-foreground">
                          Ends
                          <DateInput aria-label={`${s.label} end date`} value={d.expires_at ?? ""} onChange={(e) => void setExpiry(d.id, e.target.value)} className="h-[30px] w-[132px] rounded-md border-input bg-card px-2 py-0 text-[13px] md:text-[13px]" />
                        </span>
                      )}
                      <ConfirmAction
                        title="Remove this file from the record?" description={`${d.file_name} won't be listed here any more.`} confirm="Remove" onConfirm={() => void remove(d.id)}
                        trigger={<button type="button" aria-label={`Remove ${d.file_name}`} className="font-semibold text-muted-foreground hover:text-destructive hover:underline">Remove</button>}
                      />
                    </div>
                  ))}
                </div>
                <Button type="button" size="sm" variant="outline" className={quiet} disabled={!!uploadingType} aria-label={`Add ${s.label.toLowerCase()}`} onClick={() => { setSlot(s); picker.current?.click(); }}>
                  {busy && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}{files.length ? "Add another" : "Add file"}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <input ref={picker} type="file" tabIndex={-1} aria-label="Choose a file" className="hidden" onChange={(e) => { const file = e.target.files?.[0]; if (file && slot) { void handleFile(slot, file); } e.target.value = ""; }} />
    </Card>
  );
}
