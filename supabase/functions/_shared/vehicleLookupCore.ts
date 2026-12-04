// Combines the two independent providers. DVLA owns the legacy top-level fields
// (tax, MOT status, make, colour…); DVSA MOT history is additive under
// `motHistory`. Either provider may fail without hiding the other.
// Pure apart from injected providers, so it is unit-tested under vitest.

import type { DvlaResult } from "./dvlaVes.ts";
import type { MotHistory } from "./dvsaMot.ts";

export type CombinedLookup = DvlaResult & { motHistory: MotHistory };

type Providers = {
  dvla: (registration: string) => Promise<DvlaResult>;
  dvsa: (registration: string) => Promise<MotHistory>;
};

/** Re-serving a result for this long avoids duplicate paid calls from double taps
 *  or several screens; `checkedAt` keeps the original retrieval time. */
export const RESULT_TTL_MS = 60_000;
const MAX_CACHE = 200;

export function createVehicleLookup(providers: Providers, now: () => number = Date.now) {
  const inFlight = new Map<string, Promise<CombinedLookup>>();
  const cache = new Map<string, { at: number; value: CombinedLookup }>();

  async function run(registration: string): Promise<CombinedLookup> {
    const [dvla, motHistory] = await Promise.all([
      providers.dvla(registration).catch((): DvlaResult => ({ success: false, dvlaStatus: "unavailable", error: "DVLA_UNAVAILABLE" })),
      providers.dvsa(registration).catch((): MotHistory => ({ status: "unavailable" })),
    ]);
    return { ...dvla, registration: dvla.registration ?? registration, motHistory };
  }

  // Only cache outcomes that are stable for a minute; transient failures retry.
  const cacheable = (r: CombinedLookup) =>
    (r.dvlaStatus === "available" || r.dvlaStatus === "not_found") &&
    (r.motHistory.status === "available" || r.motHistory.status === "not_found");

  return {
    lookup(registration: string): Promise<CombinedLookup> {
      const hit = cache.get(registration);
      if (hit && now() - hit.at < RESULT_TTL_MS) return Promise.resolve(hit.value);
      if (hit) cache.delete(registration);
      const pending = inFlight.get(registration);
      if (pending) return pending;
      const task = run(registration)
        .then((value) => {
          if (cacheable(value)) {
            if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
            cache.set(registration, { at: now(), value });
          }
          return value;
        })
        .finally(() => inFlight.delete(registration));
      inFlight.set(registration, task);
      return task;
    },
  };
}
