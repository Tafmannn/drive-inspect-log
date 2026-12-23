/**
 * Recover from "the saved app asks for a file the server no longer has".
 *
 * The service worker serves the saved copy of the app, so a plain reload
 * reopens the same broken version for ever. Instead: switch to the newer
 * version if one is available; otherwise drop the saved app files so the next
 * load comes from the network. Only app files are touched. Drafts and photos
 * waiting to upload are in IndexedDB, and the worker stays registered so push
 * notifications keep working.
 */

/** Wording differs by browser: Safari, Chrome, Firefox, Vite CSS preload. */
const STALE_FILE =
  /not a valid JavaScript MIME type|dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

export function isStaleAppError(error: unknown): boolean {
  return STALE_FILE.test(error instanceof Error ? error.message : String(error));
}

const TRIED_KEY = "axentra.staleAppRecovery.at";
const RETRY_AFTER_MS = 60_000;

/** True at most once a minute, so a persistent fault can't cause a reload loop. */
export function claimAutomaticRecovery(now = Date.now()): boolean {
  try {
    const last = Number(sessionStorage.getItem(TRIED_KEY) ?? 0);
    if (now - last < RETRY_AFTER_MS) return false;
    sessionStorage.setItem(TRIED_KEY, String(now));
    return true;
  } catch {
    return false; // can't remember the attempt, so leave it to the button
  }
}

function within<T>(ms: number, promise: Promise<T>): Promise<T | undefined> {
  return Promise.race([promise, new Promise<undefined>((r) => setTimeout(() => r(undefined), ms))]);
}

function untilInstalled(worker: ServiceWorker): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (worker.state !== "installing") resolve();
    };
    worker.addEventListener("statechange", check);
    check();
  });
}

export async function recoverStaleApp(
  reload: () => void = () => window.location.reload(),
  waitMs = 20_000,
): Promise<void> {
  try {
    const sw = navigator.serviceWorker;
    const registration = await sw?.getRegistration();
    // Offline, the saved copy is all there is: never throw it away.
    if (registration && navigator.onLine !== false) {
      await within(waitMs, registration.update().catch(() => undefined));
      if (registration.installing) await within(waitMs, untilInstalled(registration.installing));
      const waiting = registration.waiting;
      if (waiting) {
        const switched = new Promise<void>((resolve) =>
          sw.addEventListener("controllerchange", () => resolve(), { once: true }));
        waiting.postMessage({ type: "SKIP_WAITING" });
        await within(waitMs, switched);
      } else if (!registration.installing) {
        const keys = await caches.keys();
        await Promise.all(keys.filter((k) => k.includes("-precache-")).map((k) => caches.delete(k)));
      }
    }
  } catch {
    // Fall through: reloading is still the best remaining option.
  }
  reload();
}
