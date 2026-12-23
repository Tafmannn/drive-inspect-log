/**
 * Full-screen camera inside the page, used on Android instead of the phone's
 * camera app. See lib/inAppCamera.ts for why.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Loader2, X, Zap, ZapOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BackClosesDialog } from "@/hooks/useBackLayer";
import { logClientEvent } from "@/lib/logger";
import { CAMERA_CONSTRAINTS, captureFrame, uprightTurn } from "@/lib/inAppCamera";

interface Props {
  readonly title: string;
  readonly fallbackLabel: string;
  readonly onCapture: (file: File) => void;
  readonly onClose: () => void;
  /** Open the phone's own picker/camera instead. */
  readonly onFallback: () => void;
}

export function InAppCamera({ title, fallbackLabel, onCapture, onClose, onFallback }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const gravity = useRef<{ x: number | null; y: number | null }>({ x: null, y: null });
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [hasTorch, setHasTorch] = useState(false);
  const [torch, setTorch] = useState(false);

  // Start the camera; release it when closed or the app is hidden, and start
  // again on return. `run` drops a stream that arrives after we've stopped.
  useEffect(() => {
    let run = 0;
    const stop = () => {
      run += 1;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setReady(false);
      setTorch(false);
    };
    const start = async () => {
      stop();
      const mine = run;
      setError(null);
      try {
        const stream = await navigator.mediaDevices.getUserMedia(CAMERA_CONSTRAINTS);
        if (mine !== run) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        const caps = stream.getVideoTracks()[0]?.getCapabilities?.() as { torch?: boolean } | undefined;
        setHasTorch(Boolean(caps?.torch));
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => {});
        }
      } catch (e) {
        if (mine !== run) return;
        const name = (e as { name?: string } | null)?.name ?? "unknown";
        setError(
          name === "NotAllowedError"
            ? "Camera access is blocked. Allow the camera for Axentra in your browser's site settings, then try again."
            : "The camera could not start. Close any other app using it, then try again.",
        );
        void logClientEvent("in_app_camera_unavailable", "warn", { source: "ui", type: "upload", message: name });
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") stop();
      else if (!streamRef.current) void start();
    };
    void start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stop();
    };
  }, []);

  useEffect(() => {
    const onMotion = (e: DeviceMotionEvent) => {
      const g = e.accelerationIncludingGravity;
      gravity.current = { x: g?.x ?? null, y: g?.y ?? null };
    };
    window.addEventListener("devicemotion", onMotion);
    return () => window.removeEventListener("devicemotion", onMotion);
  }, []);

  const toggleTorch = useCallback(async () => {
    const next = !torch;
    try {
      await streamRef.current?.getVideoTracks()[0]?.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorch(next);
    } catch {
      setHasTorch(false);
    }
  }, [torch]);

  const take = async () => {
    const video = videoRef.current;
    if (!video || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const turn = uprightTurn(gravity.current.x, gravity.current.y, window.screen.orientation?.angle ?? 0);
      onCapture(await captureFrame(video, turn, "photo.jpg"));
      onClose();
    } catch (e) {
      setError("That photo did not save. Please try again.");
      void logClientEvent("in_app_camera_capture_failed", "warn", {
        source: "ui", type: "upload", message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-[70] flex flex-col bg-black text-white outline-none"
          onPointerDownOutside={(e) => e.preventDefault()}
        >
          <BackClosesDialog />
          <header className="flex shrink-0 items-center justify-between gap-2 px-3 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))]">
            <button type="button" aria-label="Close camera" onClick={onClose} className="flex h-12 w-12 items-center justify-center rounded-full">
              <X className="h-6 w-6" />
            </button>
            <Dialog.Title className="min-w-0 truncate text-base font-semibold">{title}</Dialog.Title>
            {hasTorch ? (
              <button type="button" aria-label="Flash light" aria-pressed={torch} onClick={() => void toggleTorch()} className="flex h-12 w-12 items-center justify-center rounded-full">
                {torch ? <Zap className="h-6 w-6 text-amber-400" /> : <ZapOff className="h-6 w-6" />}
              </button>
            ) : <span className="h-12 w-12" />}
          </header>

          <div className="relative flex min-h-0 flex-1 items-center justify-center">
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              onPlaying={() => setReady(true)}
              className="h-full w-full object-contain"
            />
            {!ready && !error && <Loader2 aria-label="Starting camera" className="absolute h-8 w-8 animate-spin" />}
            {error && (
              <p role="alert" className="absolute inset-x-4 rounded-xl bg-black/80 p-4 text-center text-sm">{error}</p>
            )}
          </div>

          <footer className="grid shrink-0 grid-cols-3 items-center px-3 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
            <Button type="button" variant="ghost" className="h-12 justify-self-start px-2 text-xs text-white hover:bg-white/10 hover:text-white" onClick={onFallback}>
              {fallbackLabel}
            </Button>
            <button
              type="button"
              aria-label="Take photo"
              disabled={!ready || saving}
              onClick={() => void take()}
              className="h-[72px] w-[72px] justify-self-center rounded-full border-4 border-white bg-white/90 ring-2 ring-inset ring-black active:bg-white/60 disabled:opacity-40"
            />
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
