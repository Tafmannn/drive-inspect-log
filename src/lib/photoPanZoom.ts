/** Pan/zoom maths for the full-screen photo viewer. Pure; points are relative to the stage centre. */
export interface Point { x: number; y: number }
export interface PhotoView { zoom: number; x: number; y: number }
export interface PanLimits { imageW: number; imageH: number; stageW: number; stageH: number }

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 5;
export const FIT_VIEW: PhotoView = { zoom: 1, x: 0, y: 0 };

/** Keep the zoom in range and stop the photo being dragged past its own edges. */
export function clampView(view: PhotoView, l: PanLimits): PhotoView {
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.zoom));
  const limit = (value: number, image: number, stage: number) => {
    const max = Math.max(0, (image * zoom - stage) / 2);
    return max === 0 ? 0 : Math.min(max, Math.max(-max, value));
  };
  return { zoom, x: limit(view.x, l.imageW, l.stageW), y: limit(view.y, l.imageH, l.stageH) };
}

/**
 * Move the view by one step of a one- or two-finger gesture. The part of the photo under
 * the fingers stays under them, so a pinch zooms about the pinch point, not the centre.
 */
export function applyGesture(view: PhotoView, before: Point[], after: Point[], l: PanLimits): PhotoView {
  const [a, b] = [summarise(before), summarise(after)];
  const target = a.spread > 0 && b.spread > 0 ? (view.zoom * b.spread) / a.spread : view.zoom;
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, target));
  const ratio = zoom / view.zoom;
  return clampView({ zoom, x: b.x - (a.x - view.x) * ratio, y: b.y - (a.y - view.y) * ratio }, l);
}

function summarise(points: Point[]) {
  const [p, q] = points;
  if (!q) return { x: p.x, y: p.y, spread: 0 };
  return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, spread: Math.hypot(p.x - q.x, p.y - q.y) };
}
