type Reporter = (account: string) => Promise<void>;

// Keep reporting independent of uploads and stop collecting after sign-out.
export function scheduleReports(account: string, send: Reporter) {
  let stopped = false;
  let running = false;
  const report = async () => {
    if (running || stopped || document.hidden || !navigator.onLine) return;
    running = true;
    try {
      await send(account);
    } catch {
      // Let the last observation expire rather than writing a false zero.
    } finally {
      running = false;
    }
  };
  const delay = 15_000 + crypto.getRandomValues(new Uint32Array(1))[0] % 30_000;
  const first = window.setTimeout(report, delay);
  const interval = window.setInterval(report, 300_000);
  window.addEventListener("online", report);
  return () => {
    stopped = true;
    window.clearTimeout(first);
    window.clearInterval(interval);
    window.removeEventListener("online", report);
  };
}
