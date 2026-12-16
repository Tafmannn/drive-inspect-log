// Vector strokes are independent of the visible canvas; a confirmed signature
// can be exported after its full-screen editor has closed.
export type SignaturePoint = [number, number];
export interface SignatureStrokeData {
  ref: { w: number; h: number };
  strokes: SignaturePoint[][];
}

/** Uniform scale that fits the reference box inside the current canvas. */
export function fitScale(ref: { w: number; h: number }, cssW: number, cssH: number): number {
  if (!ref.w || !ref.h || !cssW || !cssH) return 1;
  return Math.min(cssW / ref.w, cssH / ref.h);
}

export function cloneSignature(data: SignatureStrokeData): SignatureStrokeData {
  return {
    ref: { ...data.ref },
    strokes: data.strokes.map(stroke => stroke.map(([x, y]) => [x, y])),
  };
}

export function readSignatureDraft(key?: string): SignatureStrokeData | null {
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const data = JSON.parse(raw) as SignatureStrokeData;
    if (!data?.ref || !Number.isFinite(data.ref.w) || !Number.isFinite(data.ref.h) ||
        data.ref.w <= 0 || data.ref.h <= 0 || !Array.isArray(data.strokes) || !data.strokes.length) return null;
    if (!data.strokes.every(stroke => Array.isArray(stroke) && stroke.length > 0 &&
      stroke.every(point => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)))) return null;
    return data;
  } catch { return null; }
}

export function writeSignatureDraft(key: string | undefined, data: SignatureStrokeData | null): void {
  if (!key) return;
  try {
    if (data?.strokes.length) sessionStorage.setItem(key, JSON.stringify(data));
    else sessionStorage.removeItem(key);
  } catch { /* browser may deny storage; the current session keeps the in-memory copy */ }
}

/** sessionStorage key for an inspection's confirmed signature strokes. */
export function signatureDraftKey(inspectionType: string, jobId: string, who: "driver" | "customer"): string {
  return `axentra.signature.${inspectionType}.${jobId}.${who}`;
}

/** Unconfirmed editor strokes are never mistaken for a signed inspection. */
export function signatureEditingKey(key?: string): string | undefined {
  return key ? `${key}.editing` : undefined;
}

export function clearSignerDraft(key?: string): void {
  writeSignatureDraft(key, null);
  writeSignatureDraft(signatureEditingKey(key), null);
}

/** Forget both signatures for an inspection (after submit or "Start fresh"). */
export function clearSignatureDrafts(inspectionType: string, jobId: string): void {
  clearSignerDraft(signatureDraftKey(inspectionType, jobId, "driver"));
  clearSignerDraft(signatureDraftKey(inspectionType, jobId, "customer"));
}

const STROKE_COLOR = "hsl(215 28% 17%)";
const LINE_WIDTH = 2;

export function setSignatureStyle(ctx: CanvasRenderingContext2D, lineWidth = LINE_WIDTH): void {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = STROKE_COLOR;
  ctx.fillStyle = STROKE_COLOR;
  ctx.lineWidth = lineWidth;
}

export function drawSignatureStroke(ctx: CanvasRenderingContext2D, pts: SignaturePoint[]): void {
  if (pts.length === 0) return;
  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0][0], pts[0][1], ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
}

/** Export the ink, not the empty full-screen canvas, preserving every stroke
 *  and its proportions so signatures stay legible in the compact POD box. */
export async function signatureToFile(data: SignatureStrokeData, name: string): Promise<File> {
  if (!data.strokes.length) throw new Error("No confirmed signature");
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const stroke of data.strokes) {
    for (const [x, y] of stroke) {
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  if (!Number.isFinite(left)) throw new Error("No confirmed signature");
  // Pointer capture can continue beyond a canvas edge. Retain the same
  // visible clipping as the editor instead of exporting hidden off-pad ink.
  left = Math.max(0, Math.min(data.ref.w, left));
  right = Math.max(0, Math.min(data.ref.w, right));
  top = Math.max(0, Math.min(data.ref.h, top));
  bottom = Math.max(0, Math.min(data.ref.h, bottom));
  const margin = 8;
  const width = right - left + margin * 2;
  const height = bottom - top + margin * 2;
  const scale = Math.min(2, 2048 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.ceil(width * scale));
  canvas.height = Math.max(1, Math.ceil(height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas not available");
  ctx.setTransform(scale, 0, 0, scale, (margin - left) * scale, (margin - top) * scale);
  ctx.beginPath();
  ctx.rect(0, 0, data.ref.w, data.ref.h);
  ctx.clip();
  setSignatureStyle(ctx);
  data.strokes.forEach(stroke => drawSignatureStroke(ctx, stroke));
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (!blob) return reject(new Error("Canvas toBlob failed"));
      resolve(new File([blob], name, { type: "image/png" }));
    }, "image/png");
  });
}
