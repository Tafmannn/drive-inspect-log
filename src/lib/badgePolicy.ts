// Use the same decision for Vite's asset graph and the rendered job cards.
// Live Vercel builds can omit VITE_APP_ENV.
export function vehicleBadgesEnabled(
  env: string | undefined,
  flag: string | undefined,
  production: boolean,
): boolean {
  if (env === "staging") return flag === "true";
  return flag !== "false" && (env === "production" || (!env && production));
}

// Artwork whose usage rights are not cleared (src/assets/badge-held). It is
// built and shown on staging only. Everywhere else those makes keep the neutral
// icon and the files never enter the bundle or the service worker manifest.
export function heldBadgesEnabled(env: string | undefined, flag: string | undefined): boolean {
  return env === "staging" && vehicleBadgesEnabled(env, flag, false);
}
