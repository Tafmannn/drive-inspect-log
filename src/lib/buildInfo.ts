// Which build of the app is running, so client_logs can say whether an error
// came from a phone still on an older version (the service worker keeps the
// old build until the driver taps "Update").

/** Injected by vite.config.ts at build time; absent in tests and dev tools. */
declare const __APP_BUILD__: { commit?: string; builtAt?: string; env?: string } | undefined;

export interface AppBuild {
  /** Short git commit of the build, or "unknown" for local/dev builds. */
  commit: string;
  /** ISO time the bundle was built, or null when not known. */
  builtAt: string | null;
  /** Vercel environment (production / preview), or "local". */
  env: string;
}

export function normaliseBuild(raw: { commit?: string; builtAt?: string; env?: string } | undefined | null): AppBuild {
  const commit = raw?.commit?.trim();
  return {
    commit: commit ? commit.slice(0, 7) : "unknown",
    builtAt: raw?.builtAt || null,
    env: raw?.env || "local",
  };
}

export const APP_BUILD: AppBuild = normaliseBuild(
  typeof __APP_BUILD__ === "undefined" ? undefined : __APP_BUILD__,
);
