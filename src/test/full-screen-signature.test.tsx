import { useState } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { FullScreenSignature } from "@/components/FullScreenSignature";
import { readSignatureDraft, signatureEditingKey, signatureToFile, type SignatureStrokeData } from "@/lib/signatureDraft";

const KEY = "axentra.signature.pickup.job-1.customer";
const EDIT = signatureEditingKey(KEY)!;
const OLD: SignatureStrokeData = { ref: { w: 300, h: 120 }, strokes: [[[5, 5], [60, 50]]] };
const NEW: SignatureStrokeData = { ref: { w: 350, h: 650 }, strokes: [[[20, 40], [220, 140]]] };
let resize: ResizeObserverCallback;
let ctx: { [key: string]: ReturnType<typeof vi.fn> };

function Harness({ initial = null }: { initial?: SignatureStrokeData | null }) {
  const [value, setValue] = useState(initial);
  return <>
    <span data-testid="status">{value ? "Signed" : "Not signed"}</span>
    <FullScreenSignature signer="Customer" name="Jamie Taylor" value={value} persistKey={KEY} onConfirm={setValue} />
  </>;
}

function open(signed = false) {
  fireEvent.click(screen.getByRole("button", { name: signed ? "Edit customer signature" : "Tap here to sign — Customer" }));
  const dialog = screen.getByRole("dialog", { name: "Customer signature" });
  const canvas = within(dialog).getByLabelText("Customer signature") as HTMLCanvasElement;
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 350, height: 650, right: 350, bottom: 650, x: 0, y: 0, toJSON() {} }) as DOMRect;
  canvas.setPointerCapture = vi.fn();
  canvas.releasePointerCapture = vi.fn();
  act(() => resize([{ target: canvas, contentRect: { width: 350, height: 650 } } as unknown as ResizeObserverEntry], {} as ResizeObserver));
  return { canvas, dialog };
}
function stroke(canvas: HTMLCanvasElement) {
  for (const [kind, x, y] of [["pointerdown", 20, 40], ["pointermove", 220, 140], ["pointerup", 220, 140]] as const) {
    const e = new MouseEvent(kind, { clientX: x, clientY: y, bubbles: true, cancelable: true });
    Object.defineProperty(e, "pointerId", { value: 1 });
    act(() => canvas.dispatchEvent(e));
  }
}

beforeEach(() => {
  sessionStorage.clear();
  ctx = Object.fromEntries(["setTransform", "clearRect", "save", "restore", "beginPath", "moveTo", "lineTo", "stroke", "arc", "fill", "rect", "clip"].map(k => [k, vi.fn()]));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  vi.stubGlobal("ResizeObserver", class {
    constructor(cb: ResizeObserverCallback) { resize = cb; }
    observe() {}
    disconnect() {}
  });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("Full-screen signing", () => {
  it("uses a viewport-sized modal with a flexible signing canvas and safe areas", () => {
    render(<Harness />);
    const { dialog, canvas } = open();
    expect(dialog).toHaveClass("signature-editor");
    expect(canvas).toHaveClass("signature-editor-canvas", "touch-none");
    expect(within(dialog).getByText("Jamie Taylor · Sign in the box")).toBeInTheDocument();
    const css = readFileSync("src/index.css", "utf8");
    expect(css).toMatch(/\.signature-editor\s*\{[^}]*height: 100dvh;[^}]*env\(safe-area-inset-bottom\)/);
    expect(css).toMatch(/\.signature-editor \.signature-editor-canvas\s*\{[^}]*height: 100%;[^}]*min-height: 0;/);
  });
  it("requires confirmation and never treats work in progress as signed", () => {
    render(<Harness />);
    const { canvas, dialog } = open();
    const confirm = within(dialog).getByRole("button", { name: "Confirm signature" });
    expect(confirm).toBeDisabled();
    stroke(canvas);
    expect(confirm).toBeEnabled();
    expect(readSignatureDraft(EDIT)).toEqual(NEW);
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(screen.getByTestId("status")).toHaveTextContent("Not signed");
    fireEvent.click(confirm);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("status")).toHaveTextContent("Signed");
    expect(readSignatureDraft(KEY)).toEqual(NEW);
    expect(sessionStorage.getItem(EDIT)).toBeNull();
  });
  it("cancels a new signature and deletes only the unconfirmed draft", () => {
    render(<Harness />);
    const { canvas, dialog } = open();
    stroke(canvas);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(sessionStorage.getItem(KEY)).toBeNull();
    expect(sessionStorage.getItem(EDIT)).toBeNull();
    expect(screen.getByTestId("status")).toHaveTextContent("Not signed");
    expect(within(open().dialog).getByRole("button", { name: "Confirm signature" })).toBeDisabled();
  });
  it("clear and cancel preserve a previously confirmed signature", () => {
    sessionStorage.setItem(KEY, JSON.stringify(OLD));
    render(<Harness initial={OLD} />);
    const { dialog, canvas } = open(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "Clear" }));
    expect(within(dialog).getByRole("button", { name: "Confirm signature" })).toBeDisabled();
    stroke(canvas);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(readSignatureDraft(KEY)).toEqual(OLD);
    expect(sessionStorage.getItem(EDIT)).toBeNull();
    expect(screen.getByTestId("status")).toHaveTextContent("Signed");
  });
  it("resumes unconfirmed ink after a reload without displaying Signed", () => {
    sessionStorage.setItem(EDIT, JSON.stringify(NEW));
    render(<Harness />);
    expect(screen.getByTestId("status")).toHaveTextContent("Not signed");
    const { dialog } = open();
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm signature" }));
    expect(readSignatureDraft(KEY)).toEqual(NEW);
  });
  it("exports a tight, transparent PNG independently of a mounted editor", async () => {
    const makeBlob = vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, cb) {
      expect(this.width).toBe(432); // (220 - 20 + 16) × 2
      expect(this.height).toBe(232);
      cb(new Blob(["PNG"], { type: "image/png" }));
    });
    const png = await signatureToFile(NEW, "customer.png");
    expect(png.name).toBe("customer.png");
    expect(png.type).toBe("image/png");
    expect(ctx.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, -24, -64);
    expect(ctx.rect).toHaveBeenCalledWith(0, 0, 350, 650);
    expect(ctx.clip).toHaveBeenCalledTimes(1);
    expect(ctx.moveTo).toHaveBeenCalledWith(20, 40);
    expect(ctx.lineTo).toHaveBeenCalledWith(220, 140);
    expect(makeBlob).toHaveBeenCalledTimes(1);
  });
});
