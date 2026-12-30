import { heldBadgesEnabled, vehicleBadgesEnabled } from "./src/lib/badgePolicy";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { VitePWA } from "vite-plugin-pwa";
import { checkDevServerTarget, checkSupabaseTarget } from "./src/lib/supabaseTarget";

// https://vitejs.dev/config/
export default defineConfig(({ mode, command, isPreview }) => {
  const badgeEnv = loadEnv(mode, process.cwd(), "VITE_");
  const useBadgeExtension = vehicleBadgesEnabled(
    badgeEnv.VITE_APP_ENV,
    badgeEnv.VITE_VEHICLE_BADGES_ENABLED,
    command === "build" && process.env.NODE_ENV !== "development",
  );
  const useHeldBadges = heldBadgesEnabled(badgeEnv.VITE_APP_ENV, badgeEnv.VITE_VEHICLE_BADGES_ENABLED);
  // Fail the build (not just the page) when the target project is wrong — e.g.
  // a staging branch whose own variables are missing would otherwise silently
  // fall back to the committed production .env.
  if (command === "build") {
    const env = loadEnv(mode, process.cwd(), "");
    const target = checkSupabaseTarget({
      url: env.VITE_SUPABASE_URL,
      key: env.VITE_SUPABASE_PUBLISHABLE_KEY,
      appEnv: env.VITE_APP_ENV,
      gitBranch: process.env.VERCEL_GIT_COMMIT_REF,
      deploymentEnv: process.env.VERCEL_ENV,
    });
    if (!target.ok) throw new Error("Supabase target check failed: " + target.errors.join("; "));
    console.log(`[supabase-target] building against project ${target.ref} (VITE_APP_ENV=${env.VITE_APP_ENV || "unset"})`);
  }
  // N-02: the dev server is mutation-capable and the committed .env targets
  // production, so `vite` (serve) fails closed unless the target is local or
  // staging, or production is explicitly acknowledged. Vitest does not run this
  // path (command "serve" with mode "test" uses its own inert env).
  if (command === "serve" && !isPreview && mode !== "test" && !process.env.VITEST) {
    const env = loadEnv(mode, process.cwd(), "");
    const dev = checkDevServerTarget({
      url: env.VITE_SUPABASE_URL,
      key: env.VITE_SUPABASE_PUBLISHABLE_KEY,
      projectId: env.VITE_SUPABASE_PROJECT_ID,
      allowProduction: process.env.AXENTRA_ALLOW_PRODUCTION_DEV,
    });
    if (!dev.ok) throw new Error("Supabase dev-server target check failed: " + dev.errors.join("; "));
    console.log(`[supabase-target] dev server against ${dev.kind}${dev.ref ? " " + dev.ref : ""}`);
  }
  // Stamped into the bundle so client_logs can tell which build a phone runs
  // (see src/lib/buildInfo.ts). Vercel provides the commit and environment.
  const appBuild = {
    commit: process.env.VERCEL_GIT_COMMIT_SHA ?? "",
    builtAt: command === "build" ? new Date().toISOString() : "",
    env: process.env.VERCEL_ENV ?? "local",
  };
  return {
  define: {
    __APP_BUILD__: JSON.stringify(appBuild),
  },
  server: {
    host: "::",
    port: 8080,
  },
  plugins: [
    react(),
    mode === 'development' &&
    componentTagger(),
    // Offline app shell. injectManifest (not generateSW) so the worker in
    // src/service-worker.ts stays hand-written — the push-notification
    // handlers extend the same file later. "prompt" means a new deploy never
    // silently reloads a driver; they get an in-app "Update available" prompt.
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "service-worker.ts",
      registerType: "prompt",
      injectRegister: false,
      // public/manifest.json (already linked from index.html) stays the
      // single source of truth — don't emit a second manifest.
      manifest: false,
      injectManifest: {
        globPatterns: ["**/*.{js,css,html,ico,png,svg,webp,woff2}"],
        // The Movex screenshot reader (7 MB) is fetched only by the office page that uses it.
        globIgnores: ["**/tesseract*", "**/worker.min*"],
        // The jspdf/report chunks are ~400 kB; keep them precachable.
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      },
      devOptions: { enabled: false },
    }),
  ].filter(Boolean),
  resolve: {
    alias: {
      // Workbox precaches every emitted WebP, including unused imports.
      // Exclude the additional 50 assets when badges are disabled.
      ...(!useBadgeExtension && mode !== "test" ? {
        "@/lib/badgeExtensionAssets": path.resolve(__dirname, "./src/lib/noBadgeExtension.ts"),
      } : {}),
      // Artwork awaiting rights clearance is staging only.
      ...(!useHeldBadges && mode !== "test" ? {
        "@/lib/badgeHeldAssets": path.resolve(__dirname, "./src/lib/noBadgeExtension.ts"),
      } : {}),
      "@": path.resolve(__dirname, "./src"),
    },
    dedupe: ["react", "react-dom"],
  },
  build: {
    chunkSizeWarningLimit: 500,
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom", "react-router-dom"],
          "vendor-supabase": ["@supabase/supabase-js"],
          "vendor-query": ["@tanstack/react-query"],
          "vendor-ui": [
            "@radix-ui/react-accordion",
            "@radix-ui/react-alert-dialog",
            "@radix-ui/react-aspect-ratio",
            "@radix-ui/react-avatar",
            "@radix-ui/react-checkbox",
            "@radix-ui/react-collapsible",
            "@radix-ui/react-dialog",
            "@radix-ui/react-dropdown-menu",
            "@radix-ui/react-label",
            "@radix-ui/react-popover",
            "@radix-ui/react-progress",
            "@radix-ui/react-radio-group",
            "@radix-ui/react-scroll-area",
            "@radix-ui/react-select",
            "@radix-ui/react-separator",
            "@radix-ui/react-slider",
            "@radix-ui/react-slot",
            "@radix-ui/react-switch",
            "@radix-ui/react-tabs",
            "@radix-ui/react-toggle",
            "@radix-ui/react-toggle-group",
            "@radix-ui/react-tooltip",
          ],
        },
      },
    },
  },
};
});
