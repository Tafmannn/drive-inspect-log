import { useState, useCallback, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut, Download, Loader2 } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { applyGesture, clampView, FIT_VIEW, type PanLimits, type PhotoView, type Point } from "@/lib/photoPanZoom";

interface PhotoItem {
  /** Stable identity (photo row id). Falls back to url+index when absent. */
  id?: string;
  url: string;
  label?: string;
}

interface PhotoViewerProps {
  photos: PhotoItem[];
  title: string;
  /** Total photos expected from DB — shows partial-load indicator when > photos.length */
  totalExpected?: number;
  /** Called when user taps retry for missing photos */
  onRetry?: () => void;
}

export const PhotoViewer = ({ photos, title, totalExpected, onRetry }: PhotoViewerProps) => {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [view, setView] = useState<PhotoView>(FIT_VIEW);
  const [gesturing, setGesturing] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  // Fingers (or the mouse) currently down on the photo, by pointer id.
  const pointers = useRef(new Map<number, Point>());
  const { zoom } = view;
  const [downloading, setDownloading] = useState(false);
  // Track which thumbnails failed to load so we render a single, idempotent
  // placeholder per photo. The previous implementation imperatively appended
  // a <div> on every onError fire which, combined with React re-renders,
  // could stack hundreds of placeholder boxes ("282 preview boxes" bug).
  const [failedKeys, setFailedKeys] = useState<Set<string>>(new Set());

  const keyFor = (p: PhotoItem, idx: number) => p.id ?? `${p.url}#${idx}`;

  const resetView = () => {
    pointers.current.clear();
    setGesturing(false);
    setView(FIT_VIEW);
  };

  const openPhoto = (idx: number) => {
    setSelectedIndex(idx);
    resetView();
  };

  const close = () => {
    setSelectedIndex(null);
    resetView();
  };

  const prev = () => {
    if (selectedIndex === null) return;
    setSelectedIndex(selectedIndex > 0 ? selectedIndex - 1 : photos.length - 1);
    resetView();
  };

  const next = () => {
    if (selectedIndex === null) return;
    setSelectedIndex(selectedIndex < photos.length - 1 ? selectedIndex + 1 : 0);
    resetView();
  };

  const toggleZoom = () => {
    const limits = panLimits();
    setView((v) => {
      const next = v.zoom < 2 ? 2 : v.zoom < 3 ? 3 : 1;
      const ratio = next / v.zoom;
      return clampView({ zoom: next, x: v.x * ratio, y: v.y * ratio }, limits);
    });
  };

  // offsetWidth/Height are the photo's size before the zoom transform.
  const panLimits = (): PanLimits => ({
    imageW: imageRef.current?.offsetWidth ?? 0,
    imageH: imageRef.current?.offsetHeight ?? 0,
    stageW: stageRef.current?.clientWidth ?? 0,
    stageH: stageRef.current?.clientHeight ?? 0,
  });

  const pointFor = (e: ReactPointerEvent<HTMLDivElement>): Point => {
    const box = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - box.left - box.width / 2, y: e.clientY - box.top - box.height / 2 };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || pointers.current.size >= 2) return;
    pointers.current.set(e.pointerId, pointFor(e));
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setGesturing(true);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    const before = [...pointers.current.values()];
    pointers.current.set(e.pointerId, pointFor(e));
    const after = [...pointers.current.values()];
    const limits = panLimits();
    setView((v) => applyGesture(v, before, after, limits));
  };

  const onPointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) setGesturing(false);
  };

  const handleDownload = useCallback(async () => {
    if (selectedIndex === null || downloading) return;
    const photo = photos[selectedIndex];
    if (!photo?.url) return;

    setDownloading(true);
    try {
      const response = await fetch(photo.url, { mode: "cors" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const blob = await response.blob();

      const ext = blob.type.includes("png") ? "png" : blob.type.includes("webp") ? "webp" : "jpg";
      const filename = photo.label
        ? `${photo.label.replace(/[^a-zA-Z0-9_-]/g, "_")}.${ext}`
        : `photo_${selectedIndex + 1}.${ext}`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error("[PhotoViewer] Download failed", err);
      try {
        window.open(photo.url, "_blank");
      } catch {
        toast({ title: "Download failed", description: "Could not download image.", variant: "destructive" });
      }
    } finally {
      setDownloading(false);
    }
  }, [selectedIndex, photos, downloading]);

  const hasMissing = totalExpected != null && totalExpected > photos.length;

  if (photos.length === 0 && !hasMissing) return null;

  const markFailed = (key: string) => {
    setFailedKeys((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <h4 className="text-sm font-medium text-foreground">
          {title} ({photos.length}{hasMissing ? '/' + totalExpected : ''})
        </h4>
        {hasMissing && onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="text-[11px] text-primary font-medium hover:underline"
          >
            Retry {(totalExpected ?? 0) - photos.length} missing
          </button>
        )}
      </div>
      {hasMissing && !onRetry && (
        <p className="text-[11px] text-muted-foreground">
          {(totalExpected ?? 0) - photos.length} photo(s) couldn't be loaded
        </p>
      )}
      <div className="grid grid-cols-4 gap-2">
        {photos.map((photo, idx) => {
          const k = keyFor(photo, idx);
          const failed = failedKeys.has(k);
          return (
            <button
              type="button"
              key={k}
              onClick={() => openPhoto(idx)}
              className="relative aspect-square rounded-md overflow-hidden border border-border bg-muted hover:opacity-80 transition-opacity focus:outline-none focus:ring-2 focus:ring-primary"
            >
              {failed ? (
                <div className="absolute inset-0 flex items-center justify-center bg-muted text-muted-foreground text-[10px] text-center p-1">
                  Image unavailable
                </div>
              ) : (
                <img
                  src={photo.url}
                  alt={photo.label || `Photo ${idx + 1}`}
                  className="w-full h-full object-cover"
                  loading="lazy"
                  onError={() => markFailed(k)}
                />
              )}
              {photo.label && (
                <span className="absolute bottom-0 left-0 right-0 bg-black/60 text-white text-[10px] px-1 py-0.5 truncate">
                  {photo.label}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <Dialog open={selectedIndex !== null} onOpenChange={() => close()}>
        {/* Pinned to the visible viewport (inset-0 + dvh), not 100vw/100vh:
            on iOS 100vh is the toolbar-collapsed height, so the bottom bar sat
            under Safari's toolbar, and 100vw includes any overflow. No entry
            animation: the base dialog's slide/zoom would animate from the centred
            translate this override removes, so it simply appears. */}
        <DialogContent className="left-0 top-0 translate-x-0 translate-y-0 w-full h-dvh max-w-none max-h-[100dvh] overflow-hidden overscroll-contain p-0 gap-0 border-none rounded-none sm:rounded-none bg-black/95 data-[state=open]:!animate-none data-[state=closed]:!animate-none [&>button]:hidden">
          <div className="relative w-full h-full min-h-0 flex flex-col">
            {/* Top bar */}
            <div className="flex items-center justify-between py-3 bg-black/80 z-10 pt-[calc(0.75rem+env(safe-area-inset-top))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]">
              <span className="text-white text-sm truncate mr-2">
                {selectedIndex !== null && photos[selectedIndex]?.label
                  ? photos[selectedIndex].label
                  : `Photo ${(selectedIndex ?? 0) + 1} of ${photos.length}`}
              </span>
              <div className="flex items-center gap-1">
                <Button variant="ghost" size="sm" onClick={handleDownload} disabled={downloading} className="text-white hover:bg-white/20">
                  {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                </Button>
                <Button variant="ghost" size="sm" onClick={toggleZoom} aria-label={zoom >= 3 ? "Reset zoom" : "Zoom in"} className="text-white hover:bg-white/20">
                  {zoom >= 3 ? <ZoomOut className="h-4 w-4" /> : <ZoomIn className="h-4 w-4" />}
                </Button>
                <Button variant="ghost" size="sm" onClick={close} aria-label="Close photo" className="text-white hover:bg-white/20">
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>

            {/* Image. touch-none: pinch and drag are handled here, because the
                browser can't scroll to the parts of a scaled photo off-screen. */}
            <div
              ref={stageRef}
              data-testid="photo-stage"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerEnd}
              onPointerCancel={onPointerEnd}
              onLostPointerCapture={onPointerEnd}
              className={`flex-1 min-h-0 flex items-center justify-center overflow-hidden overscroll-contain touch-none select-none ${
                zoom > 1 ? (gesturing ? "cursor-grabbing" : "cursor-grab") : ""
              }`}
            >
              {selectedIndex !== null && (
                failedKeys.has(keyFor(photos[selectedIndex], selectedIndex)) ? (
                  <div className="flex items-center justify-center text-white text-sm">
                    Image could not be loaded
                  </div>
                ) : (
                  <img
                    ref={imageRef}
                    src={photos[selectedIndex].url}
                    alt={photos[selectedIndex].label || "Photo"}
                    className={`max-w-full max-h-full object-contain ${gesturing ? "" : "transition-transform duration-200"}`}
                    style={{
                      transform: view.x || view.y
                        ? `translate(${view.x}px, ${view.y}px) scale(${zoom})`
                        : `scale(${zoom})`,
                    }}
                    draggable={false}
                    onError={() =>
                      markFailed(keyFor(photos[selectedIndex], selectedIndex))
                    }
                  />
                )
              )}
            </div>

            {/* Navigation */}
            {photos.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={prev}
                  aria-label="Previous photo"
                  className="absolute left-[max(0.5rem,env(safe-area-inset-left))] top-1/2 -translate-y-1/2 bg-black/50 hover:bg-black/70 text-white rounded-full p-2 z-10"
                >
                  <ChevronLeft className="h-6 w-6" />
                </button>
                <button
                  type="button"
                  onClick={next}
                  aria-label="Next photo"
                  className="absolute right-[max(0.5rem,env(safe-area-inset-right))] top-1/2 -translate-y-1/2 bg-black/50 hover:bg-black/70 text-white rounded-full p-2 z-10"
                >
                  <ChevronRight className="h-6 w-6" />
                </button>
              </>
            )}

            {/* Dot indicators */}
            {photos.length > 1 && photos.length <= 20 && (
              <div className="flex justify-center gap-1.5 py-3 bg-black/80 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
                {photos.map((_, idx) => (
                  <button
                    type="button"
                    key={idx}
                    onClick={() => { setSelectedIndex(idx); resetView(); }}
                    className={`w-2 h-2 rounded-full transition-colors ${
                      idx === selectedIndex ? "bg-white" : "bg-white/30"
                    }`}
                  />
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};
