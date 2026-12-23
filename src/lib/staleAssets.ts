/**
 * Recovery when a screen's code can't be loaded after a release.
 *
 * The host answers a missing /assets file with index.html (status 200), so an
 * app left open across a release fails with "text/html is not a valid
 * JavaScript MIME type". A plain reload is not enough when the offline cache
 * holds the old page: it brings the same broken version back every time.
 */
const STALE = /dynamically imported module|importing a module script failed|valid JavaScript MIME type|Unable to preload CSS/i;
const ATTEMPT_KEY = "axentra-stale-recovery-at";
const RETRY_AFTER_MS = 5 * 60_000;

export function isStaleAssetError(message: string | undefined): boolean {
  return !!message && STALE.test(message);
}

/** True for a script or stylesheet URL that was answered with a web page. */
export function isPageInsteadOfAsset(url: string, contentType: string | null): boolean {
  return /\.(js|css)$/.test(new URL(url, "http://x").pathname) && /text\/html/i.test(contentType ?? "");
}

/** Automatic recovery: online, never during an inspection, once per 5 minutes (no reload loops). */
export function claimAutoRecovery(pathname: string, now = Date.now()): boolean {
  if (/^\/inspection(\/|$)/.test(pathname) || navigator.onLine === false) return false;
  try {
    if (now - Number(sessionStorage.getItem(ATTEMPT_KEY) ?? 0) < RETRY_AFTER_MS) return false;
    sessionStorage.setItem(ATTEMPT_KEY, String(now));
    return true;
  } catch {
    return false; // can't remember the attempt, so don't risk a loop
  }
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function staleCacheEntries(): Promise<Array<() => Promise<unknown>>> {
  const found: Array<() => Promise<unknown>> = [];
  for (const name of (await caches.keys()).filter((n) => n.includes("precache"))) {
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      const page = new URL(request.url).pathname === "/index.html";
      const type = page ? null : (await cache.match(request))?.headers.get("content-type") ?? null;
      if (page || isPageInsteadOfAsset(request.url, type)) found.push(() => cache.delete(request));
    }
  }
  return found;
}

/**
 * Move to the newest version, then reload. Only the app's own files are
 * touched: saved photos, drafts and uploads live in other storage.
 */
export async function recoverFromStaleAssets(reload = () => window.location.reload()): Promise<void> {
  try {
    if (navigator.onLine !== false && "serviceWorker" in navigator && "caches" in window) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        // Listed before the update check, so a new version's files are never removed.
        const stale = reg.waiting ? [] : await staleCacheEntries();
        if (!reg.waiting) {
          await Promise.race([reg.update().catch(() => undefined), wait(5000)]);
          for (let i = 0; i < 32 && reg.installing && !reg.waiting; i++) await wait(250);
        }
        if (reg.waiting) {
          const swapped = new Promise<void>((r) =>
            navigator.serviceWorker.addEventListener("controllerchange", () => r(), { once: true }));
          reg.waiting.postMessage({ type: "SKIP_WAITING" });
          await Promise.race([swapped, wait(4000)]);
        } else {
          // Next load then takes the page and these files from the network.
          await Promise.all(stale.map((remove) => remove()));
        }
      }
    }
  } catch {
    // Fall through: a plain reload is still the best next step.
  }
  reload();
}
