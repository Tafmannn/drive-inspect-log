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
