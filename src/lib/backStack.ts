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
type Layer = { onBack: () => boolean | void; guard?: boolean };
type State = Record<string, unknown> & { axBack?: number };

const layers: Layer[] = [];
let base: string | null = null; // the page our entries currently sit on
let baseIdx: number | null = null; // its router position
let pushed = 0; // entries we hold above it
let timer: ReturnType<typeof setTimeout> | null = null;
let traversing = false; // our own history.go() is in flight
let unwound: (() => void) | null = null; // clearBackLayers() is waiting

const readState = (): State => (window.history.state as State | null) ?? {};
const depth = () => readState().axBack ?? 0;
const routerIdx = (s: unknown) => (typeof (s as State | null)?.idx === "number" ? ((s as State).idx as number) : null);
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
    pushed = depth();
    if (layers.length > 0) { base = pageId(); baseIdx = routerIdx(readState()); }
  }, 0);
}

function onPopState(e: PopStateEvent) {
  const samePage = base !== null && pageId() === base;
  if (traversing) {
    traversing = false;
    if (samePage) e.stopImmediatePropagation();
    if (depth() === 0) unwound?.();
    scheduleSync();
    return;
  }
  // A second quick Back can jump past our entry (Chrome skips entries added
  // without a tap). With unsaved work open, return to the page and ask.
  const guard = layers.find((l) => l.guard);
  const idx = routerIdx(readState());
  if (!samePage && guard && baseIdx !== null && idx !== null && idx < baseIdx) {
    if (guard.onBack() === false) {
      e.stopImmediatePropagation();
      traversing = true;
      window.history.go(baseIdx - idx + pushed);
      return;
    }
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

/**
 * Drop every layer and its history entry. Await it before
 * `navigate(..., { replace: true })`, otherwise only the top entry is replaced
 * and Back reopens the finished form.
 */
export function clearBackLayers(): Promise<void> {
  layers.length = 0;
  if (depth() === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { clearTimeout(limit); unwound = null; resolve(); };
    const limit = setTimeout(done, 500);
    unwound = done;
    scheduleSync();
  });
}

/**
 * Register an open layer. Call the returned function when it closes.
 * `guard`: unsaved work — `onBack` returning false also stops a Back that
 * would skip straight past the page.
 */
export function pushBackLayer(onBack: Layer["onBack"], guard = false): () => void {
  const layer: Layer = { onBack, guard };
  layers.push(layer);
  scheduleSync();
  return () => {
    const i = layers.indexOf(layer);
    if (i === -1) return; // already closed by Back
    layers.splice(i, 1);
    scheduleSync();
  };
}
