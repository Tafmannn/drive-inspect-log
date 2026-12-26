#!/usr/bin/env node
/**
 * Measures the size and speed of a production build, so guidance work can be compared with today.
 *
 *   VITE_SUPABASE_URL=http://127.0.0.1:54399 VITE_SUPABASE_PUBLISHABLE_KEY=test-key \
 *     npx vite build --outDir <folder>
 *   node scripts/guidance-baseline.mjs <folder> [runs]
 *
 * The page and a made-up backend are both served from this machine and every other address is
 * refused, so no real data is read or changed. Needs Playwright with Chromium.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)("playwright");
const DIST = path.resolve(process.argv[2] ?? "dist"), RUNS = Number(process.argv[3] ?? 3), APP = 54398, API = 54399;
const kB = (n) => Math.round(n / 1000), median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".webmanifest": "application/manifest+json", ".json": "application/json", ".woff2": "font/woff2", ".ico": "image/x-icon" };
const squashes = (file) => /\.(js|css|html|svg|json|webmanifest)$/.test(file);

// ---- Size ------------------------------------------------------------------
const worker = fs.readFileSync(path.join(DIST, "service-worker.js"), "utf8");
const saved = [...new Set([...worker.matchAll(/"?url"?:\s*"([^"]+)"/g)].map((m) => m[1]))].map((url) => {
  const body = fs.readFileSync(path.join(DIST, url));
  return { raw: body.length, sent: squashes(url) ? zlib.gzipSync(body).length : body.length };
});
const sum = (list, key) => list.reduce((n, x) => n + x[key], 0);

// ---- A made-up backend and the built app -------------------------------------
const day = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
const RPC = {
  driver_pay_workspace_drivers: [{ id: "d1", name: "Sample Driver", active: true }],
  driver_pay_workspace_jobs: Array.from({ length: 50 }, (_, i) => ({ id: `j${i}`, run_id: `r${i}`, reference: `SAMPLE-${i}`, vehicle_reg: "AB12 CDE", job_date: day, status: "completed", driver_profile_id: "d1", planned_miles: "50", planned_source: "route", odometer_miles: null, segment_count: 0, segments: [], direct_earnings: [], logged_expenses: [] })),
  driver_pay_agreement_history: { versions: [], cancelled: [], draft: null },
};
const TABLES = {
  app_settings: [{ key: "DRIVER_PAY_ENABLED", value: true }], organisations: [{ id: "o1", name: "Sample Org" }],
  user_profiles: [{ auth_user_id: "u1", org_id: "o1", account_status: "active", role: "admin", display_name: "Sample Admin", first_name: "Sample", full_name: "Sample Admin" }],
};
const unknown = new Set();
const api = http.createServer((req, res) => {
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "*", "content-type": "application/json" };
  const { pathname } = new URL(req.url, "http://x"), [, call] = /\/rpc\/(\w+)/.exec(pathname) ?? [], [, table] = /\/rest\/v1\/(\w+)$/.exec(pathname) ?? [];
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && !call) unknown.add(`${req.method} ${pathname}`);
  const rows = call ? RPC[call] ?? [] : pathname.endsWith("/user") ? SESSION.user : TABLES[table] ?? [];
  const one = (req.headers.accept ?? "").includes("vnd.pgrst.object") && Array.isArray(rows);
  res.writeHead(req.method === "OPTIONS" ? 204 : 200, { ...cors, "content-range": "0-0/0" }).end(req.method === "OPTIONS" || req.method === "HEAD" ? undefined : JSON.stringify(one ? rows[0] ?? null : rows));
});
const zipped = new Map();
const app = http.createServer((req, res) => {
  const asked = path.join(DIST, decodeURIComponent(new URL(req.url, "http://x").pathname));
  const file = asked.startsWith(DIST) && fs.existsSync(asked) && fs.statSync(asked).isFile() ? asked : path.join(DIST, "index.html");
  const zip = squashes(file), hashed = file.includes(`${path.sep}assets${path.sep}`);
  if (!zipped.has(file)) { const body = fs.readFileSync(file); zipped.set(file, zip ? zlib.gzipSync(body) : body); }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache", ...(zip ? { "content-encoding": "gzip" } : {}) }).end(zipped.get(file));
});
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url"), expires = Math.floor(Date.now() / 1000) + 86400;
const SESSION = { access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "u1", exp: expires, role: "authenticated" })}.sample`, refresh_token: "sample", token_type: "bearer", expires_in: 86400, expires_at: expires, user: { id: "u1", aud: "authenticated", role: "authenticated", email: "sample@example.test", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" } };

// ---- Speed -----------------------------------------------------------------
/** A mid-range phone on a slow 4G signal, and an ordinary office computer. */
const DEVICES = {
  phone: { view: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, cpu: 4, net: { latency: 150, downloadThroughput: (1.6e6 / 8), uploadThroughput: (750e3 / 8), offline: false }, ready: (p) => p.getByRole("navigation", { name: "Driver pay sections" }) },
  desktop: { view: { viewport: { width: 1440, height: 900 } }, cpu: 1, net: { latency: 20, downloadThroughput: (40e6 / 8), uploadThroughput: (10e6 / 8), offline: false }, ready: (p) => p.getByRole("link", { name: /Pay plans/ }).first() },
};
async function visit(page, device) {
  await page.goto(`http://127.0.0.1:${APP}/control/driver-pay`, { waitUntil: "commit" });
  await device.ready(page).waitFor({ timeout: 40_000 });
  return page.evaluate(() => Math.round(performance.now()));
}
/** From pressing a section to its content being drawn. */
async function sections(page, name) {
  const times = [];
  const steps = name === "phone" ? ["Earnings", "Expenses", "Overview"] : ["Earnings", "Expense claims", "Pay plans"];
  for (const label of steps) {
    const target = name === "phone" ? page.getByRole("navigation", { name: "Driver pay sections" }).getByRole("button", { name: label, exact: true }) : page.getByRole("link", { name: new RegExp(label) }).first();
    times.push(await target.evaluate((el) => new Promise((done) => { const start = performance.now(); el.click(); requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now() - start))); })));
    await page.waitForTimeout(400);
  }
  return Math.max(...times);
}
async function run(browser, name) {
  const device = DEVICES[name], context = await browser.newContext({ ...device.view, reducedMotion: "reduce" });
  await context.route((url) => !["127.0.0.1", ""].includes(url.hostname), (route) => route.abort());
  await context.addInitScript((s) => localStorage.setItem("sb-127-auth-token", s), JSON.stringify(SESSION));
  const slow = async (page) => { const cdp = await context.newCDPSession(page); await cdp.send("Network.enable"); await cdp.send("Network.emulateNetworkConditions", device.net); await cdp.send("Emulation.setCPUThrottlingRate", { rate: device.cpu }); };
  let page = await context.newPage();
  await slow(page);
  const first = await visit(page, device);
  const bytes = await page.evaluate(() => performance.getEntriesByType("resource").filter((r) => /\.(js|css|png|svg|webp|woff2)/.test(r.name)).reduce((n, r) => n + r.transferSize, 0));
  const change = await sections(page, name);
  await page.evaluate(() => navigator.serviceWorker?.ready.then(() => undefined));
  await page.close();
  page = await context.newPage();
  await slow(page);
  const again = await visit(page, device), offline = await page.evaluate(() => !!navigator.serviceWorker?.controller);
  await context.close();
  return { first, bytes, change, again, offline };
}

await Promise.all([new Promise((r) => app.listen(APP, "127.0.0.1", r)), new Promise((r) => api.listen(API, "127.0.0.1", r))]);
const browser = await chromium.launch(), speed = {};
try {
  // One at a time: side-by-side runs would slow each other down.
  for (const name of Object.keys(DEVICES)) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) runs.push(await run(browser, name));
    const of = (key) => Math.round(median(runs.map((r) => r[key])));
    speed[name] = { runs: RUNS, firstOpenMs: of("first"), firstOpenRangeMs: [Math.min(...runs.map((r) => r.first)), Math.max(...runs.map((r) => r.first))], firstOpenFilesKB: kB(of("bytes")), repeatOpenMs: of("again"), repeatUsesSavedCopy: runs.every((r) => r.offline), slowestSectionChangeMs: of("change") };
  }
} finally { await browser.close(); app.close(); api.close(); }
console.log(JSON.stringify({ installed: { files: saved.length, onDeviceMB: +(sum(saved, "raw") / 1e6).toFixed(2), downloadMB: +(sum(saved, "sent") / 1e6).toFixed(2), limitMB: 25 }, speed, unexpectedWrites: [...unknown] }, null, 1));
process.exit(0);
