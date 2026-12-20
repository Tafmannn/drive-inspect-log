// Visual refinement before/after capture (docs/visual-refinement).
// Fixture backend only (mock.cjs): no staging or production data, no credentials.
//
//   VITE_ENABLE_AUTH=false VITE_SUPABASE_URL=http://fake-supabase.test \
//   VITE_SUPABASE_PUBLISHABLE_KEY=fake-key npx vite --host 127.0.0.1 --port 8080
//   SHOTS_OUT=/abs/dir NODE_PATH=$(npm root -g) node scripts/mobile-viewport/visual-refinement-shots.cjs
//
// Writes <name>__<width>__<theme>.png plus results.json (page errors, horizontal
// overflow, toast/notification geometry) for each capture.
const { chromium } = require("playwright");
const { setup, JOBS } = require("./mock.cjs");
const fs = require("node:fs");
const path = require("node:path");

const OUT = process.env.SHOTS_OUT || path.join(__dirname, "shots", "visual-refinement");
const BASE = process.env.SHOTS_BASE || "http://127.0.0.1:8080";
fs.mkdirSync(OUT, { recursive: true });
const J = JOBS[0].id;

const ROUTES = [
  // Driver
  ["driver-home", "/"], ["driver-jobs", "/jobs"], ["job-detail", "/jobs/" + J],
  ["pickup", "/inspection/" + J + "/pickup"], ["delivery", "/inspection/" + J + "/delivery"],
  ["completed", "/jobs/completed"], ["uploads", "/pending-uploads"], ["profile", "/profile"],
  ["digital-id", "/profile/id"], ["expenses", "/expenses"], ["expense-new", "/expenses/new"],
  // Admin
  ["admin-home", "/?admin=1"], ["admin-jobs", "/jobs/master?admin=1"], ["job-new", "/jobs/new?admin=1"],
  ["pod", "/jobs/" + J + "/pod?admin=1"], ["admin-users", "/admin/users?admin=1"],
  ["control-overview", "/control?admin=1"], ["control-jobs", "/control/jobs?admin=1"],
  ["control-pod", "/control/pod-review?admin=1"], ["control-drivers", "/control/drivers?admin=1"],
  ["control-finance", "/control/finance?admin=1"], ["control-compliance", "/control/compliance?admin=1"],
  ["control-driver-pay", "/control/driver-pay?admin=1"], ["control-invoice-prep", "/control/invoice-prep?admin=1"],
  // Super admin
  ["super-home", "/?super=1"], ["super-users", "/super-admin/users?super=1"],
  ["super-attention", "/super-admin/attention?super=1"], ["super-settings", "/super-admin/settings?super=1"],
  // Shared
  ["login", "/login"], ["forgot-password", "/forgot-password"], ["not-found", "/definitely-not-a-route"],
];

const ONLY = process.env.SHOTS_ONLY ? new Set(process.env.SHOTS_ONLY.split(",")) : null;
const ALL_VIEWPORTS = {
  320: { width: 320, height: 640, dpr: 2, mobile: true },
  390: { width: 390, height: 844, dpr: 2, mobile: true },
  768: { width: 768, height: 1024, dpr: 2, mobile: true },
  1024: { width: 1024, height: 768, dpr: 1, mobile: false },
  1440: { width: 1440, height: 900, dpr: 1, mobile: false },
};
// SHOTS_WIDTHS=320,768,1024 adds the responsive sweep; default stays 390 + 1440.
const VIEWPORTS = (process.env.SHOTS_WIDTHS || "390,1440").split(",").map((w) => ALL_VIEWPORTS[w]).filter(Boolean);
const THEMES = (process.env.SHOTS_THEMES || "light,dark").split(",");

(async () => {
  const browser = await chromium.launch();
  const results = [];
  for (const theme of THEMES) for (const v of VIEWPORTS) {
    const context = await browser.newContext({
      viewport: { width: v.width, height: v.height }, deviceScaleFactor: v.dpr,
      isMobile: v.mobile, hasTouch: v.mobile, serviceWorkers: "block",
      colorScheme: theme === "dark" ? "dark" : "light", reducedMotion: "reduce",
    });
    // next-themes key + the Profile toggle key (useThemeMode), which otherwise defaults to "light".
    await context.addInitScript((t) => { try { localStorage.setItem("theme", t); localStorage.setItem("axentra-theme-mode", t); } catch { /* ignore */ } }, theme);
    await setup(context);
    for (const [name, url] of ROUTES) {
      if (ONLY && !ONLY.has(name)) continue;
      const page = await context.newPage();
      const row = { name, url, width: v.width, theme, pageErrors: [] };
      page.on("pageerror", (e) => row.pageErrors.push(e.message));
      // Only the local app and the fixture host; never a real API.
      await page.route("**/*", (route) => {
        const host = new URL(route.request().url()).hostname;
        return ["127.0.0.1", "localhost", "fake-supabase.test"].includes(host) ? route.fallback() : route.abort();
      });
      try {
        await page.goto(BASE + url, { waitUntil: "domcontentloaded" });
        await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(600);
        row.metrics = await page.evaluate(() => {
          // WCAG contrast of every status pill as actually rendered (text colour vs its own background).
          const parse = (c) => (c.match(/[\d.]+/g) || []).map(Number);
          const lum = ([r, g, b]) => {
            const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
            return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
          };
          const bgOf = (el) => {
            for (let n = el; n; n = n.parentElement) {
              const c = parse(getComputedStyle(n).backgroundColor);
              if (c.length >= 3 && (c.length < 4 || c[3] > 0.99)) return c;
              if (c.length === 4 && c[3] > 0) {
                const under = n.parentElement ? bgOf(n.parentElement) : [255, 255, 255];
                return [0, 1, 2].map((i) => c[i] * c[3] + under[i] * (1 - c[3]));
              }
            }
            return [255, 255, 255];
          };
          const pills = [...document.querySelectorAll("[data-status-tone]")].filter((el) => el.offsetParent);
          const ratios = pills.map((el) => {
            const a = lum(parse(getComputedStyle(el).color)), b = lum(bgOf(el));
            return { tone: el.getAttribute("data-status-tone"), text: el.textContent.trim().slice(0, 24), ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) };
          });
          const unnamedButtons = [...document.querySelectorAll("button")].filter(
            (b) => b.offsetParent && !(b.getAttribute("aria-label") || b.textContent.trim() || b.getAttribute("title") || b.getAttribute("aria-labelledby") || (b.labels && b.labels.length)),
          ).length;
          return {
            overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
            darkClass: document.documentElement.classList.contains("dark"),
            pills: ratios.length,
            minPillContrast: ratios.length ? Math.min(...ratios.map((r) => r.ratio)) : null,
            lowContrastPills: ratios.filter((r) => r.ratio < 4.5),
            unnamedButtons,
          };
        });
        const file = `${name}__${v.width}__${theme}.png`;
        await page.screenshot({ path: path.join(OUT, file), fullPage: v.mobile });
        row.file = file;
      } catch (e) {
        row.error = String(e.message || e).split("\n")[0];
      }
      results.push(row);
      await page.close();
    }
    await context.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
  const pills = results.flatMap((r) => (r.metrics?.lowContrastPills || []).map((p) => ({ ...p, at: `${r.name} ${r.width} ${r.theme}` })));
  const checked = results.reduce((n, r) => n + (r.metrics?.pills || 0), 0);
  console.log(`status pills checked: ${checked}; below 4.5:1: ${pills.length}`);
  for (const p of pills.slice(0, 20)) console.log("   low contrast", p.at, p.tone, JSON.stringify(p.text), p.ratio.toFixed(2));
  const unnamed = results.filter((r) => r.metrics?.unnamedButtons);
  for (const r of unnamed) console.log("   unnamed buttons", r.name, r.width, r.theme, r.metrics.unnamedButtons);
  const bad = results.filter((r) => r.error || r.pageErrors.length || r.metrics?.overflowX);
  console.log(`captured ${results.filter((r) => r.file).length}/${results.length}; issues: ${bad.length}`);
  for (const r of bad) console.log(" -", r.name, r.width, r.theme, r.error || "", r.pageErrors.join(" | ").slice(0, 160), r.metrics?.overflowX ? "OVERFLOW-X" : "");
})();
