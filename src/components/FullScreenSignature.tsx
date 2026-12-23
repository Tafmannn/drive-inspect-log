import { useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft, Check, ChevronRight, PenLine, Trash2 } from "lucide-react";
import { SignaturePad, type SignaturePadRef } from "@/components/SignaturePad";
import { Button } from "@/components/ui/button";
import { BackClosesDialog } from "@/hooks/useBackLayer";
import { readSignatureDraft, signatureEditingKey, writeSignatureDraft, type SignatureStrokeData } from "@/lib/signatureDraft";

interface FullScreenSignatureProps {
  readonly signer: "Driver" | "Customer";
  readonly name: string;
  readonly value: SignatureStrokeData | null;
  readonly persistKey?: string;
  readonly onConfirm: (data: SignatureStrokeData) => void;
}

/** A transactional editor: opening/drawing/clearing does not change the
 *  confirmed signature until Confirm is explicitly pressed. */
export function FullScreenSignature({ signer, name, value, persistKey, onConfirm }: FullScreenSignatureProps) {
  const [open, setOpen] = useState(false);
  const [hasInk, setHasInk] = useState(false);
  const padRef = useRef<SignaturePadRef>(null);
  const editingKey = signatureEditingKey(persistKey);

  function openEditor() {
    // On mobile, dismiss a still-open name keyboard before sizing the canvas.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    setHasInk(Boolean(readSignatureDraft(editingKey) ?? value));
    setOpen(true);
  }

  function cancel() {
    writeSignatureDraft(editingKey, null);
    setOpen(false);
  }

  function clear() {
    padRef.current?.clear();
    setHasInk(false);
  }

  function confirm() {
    const strokes = padRef.current?.snapshot();
    if (!strokes) return;
    writeSignatureDraft(persistKey, strokes);
    writeSignatureDraft(editingKey, null);
    onConfirm(strokes);
    setOpen(false);
  }

  return (
    <Dialog.Root open={open} onOpenChange={next => next ? openEditor() : cancel()}>
      <Dialog.Trigger asChild>
        <button
          type="button"
          aria-label={value ? `Edit ${signer.toLowerCase()} signature` : `Tap here to sign — ${signer}`}
          className="flex w-full min-h-[88px] items-center gap-3 rounded-xl border-2 border-primary/40 bg-primary/5 p-4 text-left text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary/10">
            {value ? <Check className="h-5 w-5" /> : <PenLine className="h-5 w-5" />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-base font-semibold">{value ? "Signature captured" : "Tap here to sign"}</span>
            <span className="block text-xs text-muted-foreground">{value ? "Tap to review or sign again" : "Opens full-screen signing"}</span>
          </span>
          <ChevronRight className="h-5 w-5 shrink-0" />
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[59] bg-card" />
        <Dialog.Content
          className="signature-editor"
          onPointerDownOutside={event => event.preventDefault()}
        >
          <BackClosesDialog />
          <header className="flex shrink-0 items-center justify-between gap-2">
            <div className="min-w-0">
              <Dialog.Title className="text-lg font-semibold leading-tight text-foreground">{signer} signature</Dialog.Title>
              <Dialog.Description className="truncate text-xs text-muted-foreground">
                {name.trim() ? `${name.trim()} · Sign in the box` : "Sign in the box using your finger"}
              </Dialog.Description>
            </div>
            <Button variant="ghost" className="h-11 shrink-0 px-3" onClick={cancel}>
              <ArrowLeft /> Cancel
            </Button>
          </header>
          <div className="relative flex min-h-0 flex-1 flex-col">
            {open && <SignaturePad ref={padRef} initialData={value} persistKey={editingKey} label={`${signer} signature`} className="signature-editor-canvas flex-1" onSignStart={() => setHasInk(true)} />}
          </div>
          <footer className="grid shrink-0 grid-cols-[auto_1fr] gap-2">
            <Button variant="outline" className="h-12 px-4" disabled={!hasInk} onClick={clear}><Trash2 /> Clear</Button>
            <Button className="h-12 text-base" disabled={!hasInk} onClick={confirm}><Check /> Confirm signature</Button>
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
