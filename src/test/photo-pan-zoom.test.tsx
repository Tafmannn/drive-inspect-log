/** Moving around a zoomed photo: drag to pan, pinch about the fingers, never past the edges. */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { applyGesture, clampView, FIT_VIEW, MAX_ZOOM } from "@/lib/photoPanZoom";
import { PhotoViewer } from "@/components/PhotoViewer";

// A landscape photo fitted to a phone: 400x300 in a 400x700 stage.
const L = { imageW: 400, imageH: 300, stageW: 400, stageH: 700 };

describe("photo pan/zoom maths", () => {
  it("does not move a photo that already fits", () => {
    expect(applyGesture(FIT_VIEW, [{ x: 0, y: 0 }], [{ x: 80, y: 40 }], L)).toEqual(FIT_VIEW);
  });

  it("follows the finger when zoomed, and stops at the photo's edge", () => {
    const zoomed = { zoom: 3, x: 0, y: 0 };
    expect(applyGesture(zoomed, [{ x: 0, y: 0 }], [{ x: -120, y: 30 }], L)).toEqual({ zoom: 3, x: -120, y: 30 });
    expect(applyGesture(zoomed, [{ x: 0, y: 0 }], [{ x: -900, y: 900 }], L)).toEqual({ zoom: 3, x: -400, y: 100 });
  });

  it("pinches about the point between the fingers", () => {
    const v = applyGesture(FIT_VIEW, [{ x: 50, y: 0 }, { x: 150, y: 0 }], [{ x: 0, y: 0 }, { x: 200, y: 0 }], L);
    expect(v).toEqual({ zoom: 2, x: -100, y: 0 });
  });

  it("limits the zoom range and recentres when back to fit", () => {
    expect(clampView({ zoom: 99, x: 0, y: 0 }, L).zoom).toBe(MAX_ZOOM);
    expect(clampView({ zoom: 0.4, x: 90, y: 90 }, L)).toEqual(FIT_VIEW);
  });
});

describe("PhotoViewer — moving a zoomed photo", () => {
  afterEach(() => vi.restoreAllMocks());

  it("drags the zoomed photo and recentres on the next one", () => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
    render(<PhotoViewer photos={[{ id: "a", url: "a.jpg" }, { id: "b", url: "b.jpg" }]} title="Pickup" />);
    fireEvent.click(screen.getByAltText("Photo 1"));
    const dialog = within(screen.getByRole("dialog"));
    const stage = dialog.getByTestId("photo-stage");
    const image = () => dialog.getByRole("img");
    const at = (clientX: number) => ({ clientX, clientY: 0, button: 0 });

    fireEvent.click(dialog.getByLabelText("Zoom in"));
    fireEvent(stage, new MouseEvent("pointerdown", { bubbles: true, ...at(200) }));
    fireEvent(stage, new MouseEvent("pointermove", { bubbles: true, ...at(120) }));
    fireEvent(stage, new MouseEvent("pointerup", { bubbles: true, ...at(120) }));
    expect(image().style.transform).toBe("translate(-80px, 0px) scale(2)");

    fireEvent(stage, new MouseEvent("pointermove", { bubbles: true, ...at(20) })); // finger is up
    expect(image().style.transform).toBe("translate(-80px, 0px) scale(2)");

    fireEvent.click(dialog.getByLabelText("Next photo"));
    expect(image().style.transform).toBe("scale(1)");
  });
});
