import { useRef } from "react";
import { Camera, History, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { DigitalIdCredential } from "../hooks/useDigitalCredential";
import { useDigitalIdAdmin } from "../hooks/useDigitalIdAdmin";
import { InlineError } from "@/components/ui-kit/InlineError";

/** Admin-only management area, separate from the customer-facing ID. */
export function DigitalIdAdminTools({
  credential, onChanged,
}: Readonly<{
  credential: DigitalIdCredential;
  onChanged: () => Promise<void>;
}>) {
  const input = useRef<HTMLInputElement>(null);
  const { busy, candidate, setCandidate, events, historyError, upload, reviewProfilePhoto, remove } = useDigitalIdAdmin(credential, onChanged);

  return (
    <section className="mt-5 space-y-3 rounded-2xl border border-border bg-card p-4" aria-label="Digital ID administration">
      <div className="flex items-center gap-2">
        <Camera className="h-4 w-4 text-primary" />
        <h2 className="text-sm font-semibold">Manage company ID</h2>
      </div>
      <p className="text-xs text-muted-foreground">
        Driver number {credential.driver_id} · Version {credential.credential_version}.
        Only administrators can change the company ID photograph.
      </p>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        aria-label="Select Digital ID photograph"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void upload(file);
          event.target.value = "";
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={busy || !credential.org_id}
          onClick={() => input.current?.click()}
        >
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Camera className="mr-2 h-4 w-4" />}
          {credential.photo_path ? "Replace photo" : "Upload photo"}
        </Button>
        <Button type="button" variant="outline" className="min-h-11" disabled={busy || !credential.org_id}
          onClick={() => void reviewProfilePhoto()}>Use profile photograph</Button>
        {credential.photo_path && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void remove()}>
            <Trash2 className="mr-2 h-4 w-4" /> Remove photo
          </Button>
        )}
      </div>
      {candidate && <div className="rounded-xl border p-3 space-y-3">
        <p className="text-sm font-medium">Review photograph before issuing it on the company ID</p>
        <img src={candidate.preview} alt="Profile photograph for approval" className="h-40 w-40 rounded-xl object-cover" />
        <p className="text-xs text-muted-foreground">The approved copy is stored separately. Future profile changes cannot alter the official ID.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={busy} onClick={() => {
            const file = candidate.file;
            setCandidate(null);
            void upload(file);
          }}>Approve and use photograph</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => setCandidate(null)}>Cancel</Button>
        </div>
      </div>}
      <div className="border-t border-border pt-3">
        <div className="mb-2 flex items-center gap-2 text-xs font-semibold">
          <History className="h-4 w-4" /> Credential history
        </div>
        {historyError && <InlineError variant="field">History unavailable: {historyError}</InlineError>}
        {!historyError && events.length === 0 && <p className="text-xs text-muted-foreground">No history recorded yet.</p>}
        {!historyError && (
          <ul className="max-h-40 space-y-2 overflow-y-auto">
            {events.map((event) => (
              <li key={event.id} className="flex items-start justify-between gap-3 text-xs">
                <span className="capitalize">{event.event_type.replace(/_/g, " ")} · V{event.credential_version}</span>
                <time className="shrink-0 text-muted-foreground" dateTime={event.created_at}>
                  {new Date(event.created_at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                </time>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
