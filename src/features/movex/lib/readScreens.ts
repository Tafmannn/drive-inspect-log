/**
 * Reads Movex screenshots on this device with Tesseract (Apache 2.0). Nothing is
 * uploaded and nothing is paid for: the reader and its English data ship with the
 * app and are fetched only when somebody uses this.
 */
import coreUrl from "tesseract.js-core/tesseract-core-lstm.wasm.js?url";
import coreSimdUrl from "tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url";
import workerUrl from "tesseract.js/dist/worker.min.js?url";
import englishUrl from "@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url";
import type { ReadLine, ScreenReading } from "./movexScreens";

export const MAX_SCREENS = 12;
const MAX_FILE = 15 * 1024 * 1024;
const WIDTH = 1200;
const LOAD_MS = 60_000;
const READ_MS = 45_000;
const COULD_NOT_LOAD = "The screenshot reader couldn't be loaded. Check your connection and try again.";
const COULD_NOT_READ = "The screenshots took too long to read. Try again with fewer.";

const absolute = (url: string) => new URL(url, window.location.href).href;
// A tiny program that only a browser with SIMD accepts.
const SIMD = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

/** Heights (in thousandths of the width) where the right-hand side has a solid patch of Movex's red. */
export function redMarks(data: Uint8ClampedArray, width: number, height: number): number[] {
  const step = 3;
  const rows: number[] = [];
  for (let y = 0; y < height; y += step) {
    let n = 0;
    for (let x = Math.floor(width * 0.72); x < width * 0.92; x += step) {
      const i = (y * width + x) * 4;
      if (data[i] > 140 && data[i + 1] < 100 && data[i + 2] < 90) n++;
    }
    if (n >= 2) rows.push(y);
  }
  const marks: number[] = [];
  let from = -1;
  for (let i = 0; i < rows.length; i++) {
    if (from < 0) from = rows[i];
    if (i === rows.length - 1 || rows[i + 1] - rows[i] > 8 * step) {
      const size = rows[i] - from;
      // A ring about 57 thousandths tall. Red words ("ABORT") are shorter, banners taller.
      if (size > width * 0.035 && size < width * 0.09) marks.push(((from + rows[i]) / 2 / width) * 1000);
      from = -1;
    }
  }
  return marks;
}

async function draw(file: File) {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = WIDTH / image.width;
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = Math.min(Math.round(image.height * scale), 12_000);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("This browser can't read pictures.");
  ctx.drawImage(image, 0, 0, WIDTH, Math.round(image.height * scale));
  image.close();
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const marks = redMarks(pixels.data, canvas.width, canvas.height);
  const strong = document.createElement("canvas");
  strong.width = canvas.width;
  strong.height = canvas.height;
  const d = pixels.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114 < 205 ? 0 : 255;
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  strong.getContext("2d")!.putImageData(pixels, 0, 0);
  return { canvas, strong, marks };
}

export async function readScreens(files: File[], onProgress?: (done: number, total: number) => void): Promise<ScreenReading[]> {
  if (files.length > MAX_SCREENS) throw new Error(`Choose up to ${MAX_SCREENS} screenshots.`);
  for (const f of files) {
    if (!f.type.startsWith("image/")) throw new Error("Choose screenshots, not other files.");
    if (f.size > MAX_FILE) throw new Error("A screenshot is over 15 MB.");
  }
  const { createWorker, PSM } = await import("tesseract.js");
  let fail: (e: Error) => void = () => undefined;
  // The library can report a failure only through this handler, so everything below also waits on it.
  const broken = new Promise<never>((_, reject) => { fail = reject; });
  broken.catch(() => undefined);
  const limit = (ms: number) => setTimeout(() => fail(new Error(COULD_NOT_READ)), ms);
  let timer = limit(LOAD_MS);
  const starting = createWorker("eng", 1, {
    workerPath: absolute(workerUrl), corePath: absolute(WebAssembly.validate(SIMD) ? coreSimdUrl : coreUrl), workerBlobURL: false, cacheMethod: "none",
    // The library adds "/eng.traineddata.gz" to this. The built file has its own name, so that part goes in the query, which servers ignore.
    langPath: `${absolute(englishUrl)}?as=`,
    errorHandler: () => fail(new Error(COULD_NOT_LOAD)),
  }).catch(() => { throw new Error(COULD_NOT_LOAD); });
  let worker: Awaited<typeof starting>;
  try {
    worker = await Promise.race([starting, broken]);
  } catch (e) {
    clearTimeout(timer);
    void starting.then((w) => w.terminate(), () => undefined);
    throw e;
  }
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    const lines = async (canvas: HTMLCanvasElement): Promise<ReadLine[]> => {
      clearTimeout(timer);
      timer = limit(READ_MS);
      const { data } = await Promise.race([worker.recognize(canvas, {}, { blocks: true, text: false }), broken]);
      const s = 1000 / canvas.width;
      return (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.map((l) => ({
        text: l.text.trim(), confidence: l.confidence, x0: l.bbox.x0 * s, x1: l.bbox.x1 * s, y0: l.bbox.y0 * s, y1: l.bbox.y1 * s,
      }))));
    };
    const out: ScreenReading[] = [];
    for (const file of files) {
      const { canvas, strong, marks } = await draw(file);
      out.push({ plain: await lines(canvas), contrast: await lines(strong), redMarks: marks });
      onProgress?.(out.length, files.length);
    }
    return out;
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}
