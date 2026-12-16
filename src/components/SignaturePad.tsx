// src/components/SignaturePad.tsx
// DPR-aware, pointer-event-based signature pad for mobile reliability.
//
// Strokes are kept as vectors, not just as canvas pixels. Rotating the phone
// resizes the canvas (it is width:100%), which wipes its backing store; the
// previous version copied the old pixels back, so a signature drawn across a
// wide landscape canvas was permanently clipped when the canvas shrank back
// to portrait. Now every resize redraws the strokes, uniformly scaled to fit,
// and new strokes are mapped into the same space so they land under the finger.

import { useRef, useEffect, useCallback, forwardRef, useImperativeHandle } from "react";
import { cloneSignature, drawSignatureStroke, fitScale, readSignatureDraft, setSignatureStyle, writeSignatureDraft, type SignaturePoint as Point, type SignatureStrokeData as StrokeData } from "@/lib/signatureDraft";

export interface SignaturePadRef {
  clear: () => void;
  toFile: (name: string) => Promise<File>;
  isEmpty: () => boolean;
  snapshot: () => StrokeData | null;
}

interface SignaturePadProps {
  onSignStart?: () => void;
  className?: string;
  /** Optional fixed height override; otherwise the signing surface scales with the viewport. */
  height?: number;
  label?: string;
  /** A confirmed signature may seed an edit without mutating the original. */
  initialData?: StrokeData | null;
  /**
   * When set, strokes are kept in sessionStorage under this key, so the
   * signature survives the page being reloaded in the same tab (iOS reloads
   * backgrounded tabs under memory pressure). Cleared by `clear()`.
   */
  persistKey?: string;
}

// Rebase the visible strokes only when drawing resumes after a resize.
// Without this, new ink in the extra space of a taller/wider pad can fall
// outside the old reference box and get clipped on the next rotation.
function fitDrawingToCanvas(data: StrokeData, size: StrokeData["ref"]): StrokeData {
  if (!data.strokes.length) return { ref: { ...size }, strokes: [] };
  if (data.ref.w === size.w && data.ref.h === size.h) return data;
  const scale = fitScale(data.ref, size.w, size.h);
  return {
    ref: { ...size },
    strokes: data.strokes.map((stroke) => stroke.map(([x, y]): Point => [x * scale, y * scale])),
  };
}

export const SignaturePad = forwardRef<SignaturePadRef, SignaturePadProps>(
  ({ onSignStart, className = "", height, label, persistKey, initialData }, ref) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const drawing = useRef(false);
    const data = useRef<StrokeData>(readSignatureDraft(persistKey) ?? (initialData ? cloneSignature(initialData) : { ref: { w: 0, h: 0 }, strokes: [] }));
    const size = useRef({ w: 0, h: 0 }); // current CSS content size
    const onSignStartRef = useRef(onSignStart);
    onSignStartRef.current = onSignStart;

    const context = useCallback(() => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) return null;
      const dpr = window.devicePixelRatio || 1;
      const s = fitScale(data.current.ref, size.current.w, size.current.h);
      ctx.setTransform(dpr * s, 0, 0, dpr * s, 0, 0);
      setSignatureStyle(ctx, 2 / s);
      return ctx;
    }, []);

    const redraw = useCallback(() => {
      const canvas = canvasRef.current;
      const ctx = context();
      if (!canvas || !ctx) return;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
      for (const pts of data.current.strokes) drawSignatureStroke(ctx, pts);
    }, [context]);

    const persist = useCallback(() => {
      writeSignatureDraft(persistKey, data.current);
    }, [persistKey]);

    // Restored ink enables the editor controls, but confirmation is separate.
    useEffect(() => {
      if (data.current.strokes.length) onSignStartRef.current?.();
    }, []);

    // ── Size the backing store to the element and redraw on every resize ──
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const observer = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const { width, height: h } = entry.contentRect;
          if (width === 0 || h === 0) continue; // hidden (e.g. inactive step)
          const dpr = window.devicePixelRatio || 1;
          size.current = { w: width, h };
          canvas.width = Math.round(width * dpr);
          canvas.height = Math.round(h * dpr);
          redraw();
        }
      });
      observer.observe(canvas);
      return () => observer.disconnect();
    }, [redraw]);

    // ── Pointer handlers ───────────────────────────────────────────────
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      // Pointer position in the strokes' reference space. clientLeft/Top
      // skip the border so the ink lands exactly under the finger.
      const toRef = (e: PointerEvent): Point => {
        const rect = canvas.getBoundingClientRect();
        const s = fitScale(data.current.ref, size.current.w, size.current.h);
        return [
          (e.clientX - rect.left - canvas.clientLeft) / s,
          (e.clientY - rect.top - canvas.clientTop) / s,
        ];
      };

      const onDown = (e: PointerEvent) => {
        e.preventDefault();
        if (size.current.w === 0) return;
        canvas.setPointerCapture(e.pointerId);
        drawing.current = true;
        data.current = fitDrawingToCanvas(data.current, size.current);
        const p = toRef(e);
        data.current.strokes.push([p]);
        const ctx = context();
        if (ctx) drawSignatureStroke(ctx, [p]);
        if (data.current.strokes.length === 1) onSignStartRef.current?.();
      };

      const onMove = (e: PointerEvent) => {
        if (!drawing.current) return;
        e.preventDefault();
        data.current = fitDrawingToCanvas(data.current, size.current);
        const stroke = data.current.strokes[data.current.strokes.length - 1];
        const prev = stroke[stroke.length - 1];
        const p = toRef(e);
        stroke.push(p);
        const ctx = context();
        if (ctx) drawSignatureStroke(ctx, [prev, p]);
      };

      const onUp = (e: PointerEvent) => {
        if (!drawing.current) return;
        drawing.current = false;
        try { canvas.releasePointerCapture(e.pointerId); } catch { /* ok */ }
        persist();
      };

      canvas.addEventListener("pointerdown", onDown, { passive: false });
      canvas.addEventListener("pointermove", onMove, { passive: false });
      canvas.addEventListener("pointerup", onUp);
      canvas.addEventListener("pointercancel", onUp);

      return () => {
        canvas.removeEventListener("pointerdown", onDown);
        canvas.removeEventListener("pointermove", onMove);
        canvas.removeEventListener("pointerup", onUp);
        canvas.removeEventListener("pointercancel", onUp);
      };
    }, [context, persist]);

    // ── Imperative API ─────────────────────────────────────────────────
    useImperativeHandle(ref, () => ({
      clear() {
        data.current = { ref: { w: 0, h: 0 }, strokes: [] };
        redraw();
        persist();
      },
      async toFile(name: string): Promise<File> {
        const canvas = canvasRef.current;
        if (!canvas) throw new Error("Canvas not available");
        return new Promise((resolve, reject) => {
          canvas.toBlob(
            (blob) => {
              if (!blob) return reject(new Error("Canvas toBlob failed"));
              resolve(new File([blob], name, { type: "image/png" }));
            },
            "image/png"
          );
        });
      },
      snapshot() {
        return data.current.strokes.length ? cloneSignature(data.current) : null;
      },
      isEmpty() {
        return data.current.strokes.length === 0;
      },
    }), [redraw, persist]);

    return (
      <canvas
        ref={canvasRef}
        aria-label={label}
        className={`signature-pad block w-full border-2 border-input rounded-xl bg-white touch-none select-none ${className}`}
        style={height === undefined ? undefined : { height }}
      />
    );
  }
);

SignaturePad.displayName = "SignaturePad";
