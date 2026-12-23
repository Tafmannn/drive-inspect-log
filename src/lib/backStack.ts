/**
 * Makes the phone's Back button (and back swipe) close what is on top of the
 * page (camera, signature, dialog, inspection step) before leaving the page.
 *
 * Each open layer owns one browser history entry with the same URL and router
 * state as the page, plus a depth number (`axBack`). Back pops an entry and we
 * close the matching layer. One real entry per layer matters: Chrome skips
 * entries a page adds without a tap, so re-adding a single entry after every
 * Back would let the next Back leave the page.
 *
 * Import this before the router mounts: our popstate listener has to run first
 * so the router never sees a pop that only closed a layer.
 */
type Layer = { onBack: () => boolean | void };
type State = Record<string, unknown> & { axBack?: number };

const layers: Layer[] = [];
let base: string | null = null; // the page our entries currently sit on
let timer: ReturnType<typeof setTimeout> | null = null;
let traversing = false; // our own history.go() is in flight

const readState = (): State => (window.history.state as State | null) ?? {};
const depth = () => readState().axBack ?? 0;
const pageId = () => `${window.location.href}|${String(readState().key)}|${String(readState().idx)}`;

/** Match history to the open layers, once this tick's opens/closes/navigation settle. */
function scheduleSync() {
  if (timer !== null) return;
  timer = setTimeout(() => {
    timer = null;
    if (typeof window === "undefined") return; // test page torn down
    if (traversing) return; // popstate re-syncs
    const from = depth();
    if (from > layers.length) {
      traversing = true;
      base = pageId();
      window.history.go(layers.length - from);
      return;
    }
    for (let d = from + 1; d <= layers.length; d++) {
      window.history.pushState({ ...readState(), axBack: d }, "");
    }
    if (layers.length > 0) base = pageId();
  }, 0);
}

function onPopState(e: PopStateEvent) {
  const samePage = base !== null && pageId() === base;
  if (traversing) {
    traversing = false;
    if (samePage) e.stopImmediatePropagation();
    scheduleSync();
    return;
  }
  if (samePage && layers.length > 0) {
    e.stopImmediatePropagation();
    const target = depth();
    while (layers.length > target) {
      const layer = layers.pop()!;
      if (layer.onBack() === false) {
        layers.push(layer); // refused (e.g. busy): stay open
        break;
      }
    }
  }
  // Also clears an entry left behind when a page navigated away with a layer open.
  scheduleSync();
}

if (typeof window !== "undefined") window.addEventListener("popstate", onPopState, true);

/** Register an open layer. Call the returned function when it closes. */
export function pushBackLayer(onBack: Layer["onBack"]): () => void {
  const layer: Layer = { onBack };
  layers.push(layer);
  scheduleSync();
  return () => {
    const i = layers.indexOf(layer);
    if (i === -1) return; // already closed by Back
    layers.splice(i, 1);
    scheduleSync();
  };
}
