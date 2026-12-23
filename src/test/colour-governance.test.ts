/**
 * Colour governance (visual refinement v1).
 *
 * Status and feedback colours must come from the semantic tokens
 * (success / warning / destructive / info / neutral, see docs/visual-refinement/
 * STATUS_COLOUR_MAP.md), never from raw Tailwind palette classes such as
 * `bg-amber-100` or arbitrary hex classes such as `text-[#1E4FA8]`. Otherwise
 * dark mode, contrast and the status map drift apart again.
 *
 * The files below are the only justified exceptions, each capped at its
 * current count. Adding a raw colour anywhere else, or more of them in an
 * allowed file, fails this test. Lowering a count is always welcome: update
 * the cap in the same change.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const SRC = path.resolve(__dirname, "..");

const RAW_PALETTE =
  /\b(?:bg|text|border|ring|from|via|to|fill|stroke|divide|outline|decoration|shadow|accent|caret)-(?:red|green|emerald|amber|orange|yellow|blue|sky|violet|purple|rose|lime|teal|indigo|pink|fuchsia|cyan)-\d{2,3}\b/g;
const ARBITRARY_HEX = /-\[#[0-9a-fA-F]{3,8}\]/g;
const INLINE_COLOUR = /(?:color|Color|background|fill|stroke)\s*:\s*["'`](?:#|rgb|hsl\()/g;

interface Allowance {
  raw?: number;
  hex?: number;
  inline?: number;
  why: string;
}

/** Paths are relative to src/. */
const ALLOWED: Record<string, Allowance> = {
  "components/ui-kit/StatusPill.tsx": {
    raw: 15,
    why: 'surface="dark" variant: tuned light tints for pills on the fixed navy surface, which has no theme token',
  },
  "components/ui-kit/InlineError.tsx": {
    raw: 6,
    why: 'surface="dark" variant: red tints for errors on the fixed navy auth surface',
  },
  "features/onboarding/components/DriverIdCard.tsx": {
    raw: 9,
    why: "Digital ID card is a branded credential artefact with a fixed navy design in both themes",
  },
  "features/onboarding/components/DriverIdCardV2.tsx": {
    raw: 26,
    why: "Digital ID card is a branded credential artefact with a fixed navy design in both themes",
  },
  "pages/Login.tsx": { hex: 18, why: "Fixed navy brand auth surface (gradient, glass panels)" },
  "pages/Welcome.tsx": { raw: 8, hex: 16, why: "Fixed navy brand auth surface; success/notice tints for that surface" },
  "pages/ResetPassword.tsx": { raw: 8, hex: 17, why: "Fixed navy brand auth surface; success/notice tints for that surface" },
  "pages/ForgotPassword.tsx": { raw: 5, hex: 13, why: "Fixed navy brand auth surface; success tints for that surface" },
  "components/BrandHeader.tsx": { hex: 5, why: "Brand header gradient (navy → cobalt), identical in both themes" },
  "features/portal/components/PortalUi.tsx": {
    raw: 3,
    hex: 2,
    why: "Decorative hero light-streaks and accent bar on the fixed navy portal hero; empty-state wash",
  },
  "features/portal/components/PortalLayout.tsx": { hex: 1, why: "Portal light-mode page wash (dark mode uses the token)" },
  "features/damage/components/VehicleDiagramSvg.tsx": {
    inline: 4,
    why: "SVG vehicle line drawing colours for the damage diagram",
  },
  "components/InAppCamera.tsx": { raw: 1, why: "Torch-on icon on the always-black camera viewfinder (no theme surface)" },
  "pages/JobDetail.tsx": { hex: 1, why: "Safe-area strip under the notch matching the fixed navy brand header" },
  "lib/statusTones.ts": {
    inline: 10,
    why: "TONE_HEX: the single hex source for print/PDF surfaces that cannot read CSS variables (tested against the tokens)",
  },
};

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "test" && entry.name !== "__tests__") walk(p, out);
    } else if (/\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      out.push(p);
    }
  }
  return out;
}

const count = (text: string, re: RegExp) => (text.match(re) || []).length;

const usage = walk(SRC).map((file) => {
  const text = fs.readFileSync(file, "utf8");
  return {
    rel: path.relative(SRC, file).split(path.sep).join("/"),
    raw: count(text, RAW_PALETTE),
    hex: count(text, ARBITRARY_HEX),
    inline: count(text, INLINE_COLOUR),
  };
});

describe("colour governance", () => {
  it("scans the source tree", () => {
    expect(usage.length).toBeGreaterThan(200);
  });

  it("uses no raw palette, arbitrary hex or inline colours outside the justified exceptions", () => {
    const violations = usage.flatMap(({ rel, raw, hex, inline }) => {
      const allow = ALLOWED[rel];
      const out: string[] = [];
      if (raw > (allow?.raw ?? 0)) out.push(`${rel}: ${raw} raw palette classes (allowed ${allow?.raw ?? 0})`);
      if (hex > (allow?.hex ?? 0)) out.push(`${rel}: ${hex} arbitrary hex classes (allowed ${allow?.hex ?? 0})`);
      if (inline > (allow?.inline ?? 0)) out.push(`${rel}: ${inline} inline colour literals (allowed ${allow?.inline ?? 0})`);
      return out;
    });
    expect(violations, "Use semantic tokens (bg-success-soft, text-warning, bg-primary …); see docs/visual-refinement/DESIGN_SYSTEM.md").toEqual([]);
  });

  it("keeps every exception justified and still needed", () => {
    for (const [rel, allow] of Object.entries(ALLOWED)) {
      expect(allow.why.length, rel).toBeGreaterThan(20);
      expect(fs.existsSync(path.join(SRC, rel)), `${rel} no longer exists: remove it from ALLOWED`).toBe(true);
      const u = usage.find((x) => x.rel === rel);
      const used = (u?.raw ?? 0) + (u?.hex ?? 0) + (u?.inline ?? 0);
      expect(used, `${rel} no longer needs its exception: remove it from ALLOWED`).toBeGreaterThan(0);
    }
  });

  it("detects the patterns it guards against", () => {
    expect(count('className="bg-amber-100 text-orange-700"', RAW_PALETTE)).toBe(2);
    expect(count('className="text-[#1E4FA8] bg-[#fff]"', ARBITRARY_HEX)).toBe(2);
    expect(count('style={{ backgroundColor: "#FEF3C7", color: "rgb(1,2,3)" }}', INLINE_COLOUR)).toBe(2);
    expect(count('className="bg-success-soft text-warning border-destructive-border"', RAW_PALETTE)).toBe(0);
  });
});
