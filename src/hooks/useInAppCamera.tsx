/**
 * Route a photo `<input type="file">` through the in-app camera on Android.
 *
 * Put `onClick={intercept(title, onFile)}` on the input and render `camera`.
 * Label taps and `input.click()` both reach that handler. Elsewhere it does
 * nothing and the input behaves as normal.
 */
import { useRef, useState, type MouseEvent } from "react";
import { InAppCamera } from "@/components/InAppCamera";
import { shouldUseInAppCamera } from "@/lib/inAppCamera";

interface Request {
  title: string;
  input: HTMLInputElement;
  onFile: (file: File) => void;
}

export function useInAppCamera(fallbackLabel: string) {
  const [request, setRequest] = useState<Request | null>(null);
  const bypass = useRef(false);

  const intercept = (title: string, onFile: (file: File) => void) => (e: MouseEvent<HTMLInputElement>) => {
    if (bypass.current || !shouldUseInAppCamera()) return;
    e.preventDefault();
    setRequest({ title, input: e.currentTarget, onFile });
  };

  const camera = request && (
    <InAppCamera
      title={request.title}
      fallbackLabel={fallbackLabel}
      onCapture={request.onFile}
      onClose={() => setRequest(null)}
      onFallback={() => {
        bypass.current = true;
        try { request.input.click(); } finally { bypass.current = false; }
        setRequest(null);
      }}
    />
  );

  return { intercept, camera };
}
