// Guards the semantic status colour families in src/index.css (light + dark).
// Every family is used as: text/icon on cards, the page and its own soft colour;
// text on 10–15% tints of itself (bg-x/10, bg-x/15); and as a solid fill with its
// -foreground text. All of those must clear WCAG AA 4.5:1.
// See docs/visual-refinement/DESIGN_SYSTEM.md.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "../index.css"), "utf8");

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`missing ${selector}`);
  const body = css.slice(start, css.indexOf("\n  }", start));
  const vars: Record<string, string> = {};
  for (const m of body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) vars[m[1]] = m[2].trim();
  return vars;
}
const light = block(":root");
const dark = { ...light, ...block(".dark") };

type RGB = [number, number, number];
type RGBA = { rgb: RGB; a: number };
function parse(value: string): RGBA {
  const m = value.match(/^([\d.]+)\s+([\d.]+)%\s+([\d.]+)%(?:\s*\/\s*([\d.]+))?$/);
  if (!m) throw new Error(`not an HSL triplet: ${value}`);
  const [h, s, l] = [Number(m[1]), Number(m[2]) / 100, Number(m[3]) / 100];
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return { rgb: [f(0) * 255, f(8) * 255, f(4) * 255], a: m[4] ? Number(m[4]) : 1 };
}
const over = (top: RGB, bottom: RGB, alpha: number): RGB =>
  top.map((v, i) => v * alpha + bottom[i] * (1 - alpha)) as RGB;
function lum([r, g, b]: RGB) {
  const c = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b);
}
function ratio(a: RGB, b: RGB) {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const FAMILIES = [
  ["success", "success-soft"],
  ["warning", "warning-soft"],
  ["destructive", "danger-soft"],
  ["info", "info-soft"],
  ["neutral", "neutral-soft"],
] as const;

describe.each([
  ["light", light],
  ["dark", dark],
] as const)("semantic status tokens (%s)", (_theme, vars) => {
  const page = parse(vars.background).rgb;
  const card = parse(vars.card).rgb;

  it.each(FAMILIES)("%s clears 4.5:1 in every use", (name, softName) => {
    const base = parse(vars[name]).rgb;
    const fg = parse(vars[`${name}-foreground`]).rgb;
    const soft = parse(vars[softName]);
    const softOnCard = over(soft.rgb, card, soft.a);
    const checks: Record<string, number> = {
      "solid fill + foreground": ratio(fg, base),
      "text on card": ratio(base, card),
      "text on page": ratio(base, page),
      "text on soft": ratio(base, softOnCard),
      "text on /10 tint (card)": ratio(base, over(base, card, 0.1)),
      "text on /15 tint (card)": ratio(base, over(base, card, 0.15)),
      "text on /10 tint (page)": ratio(base, over(base, page, 0.1)),
      "text on /15 tint (page)": ratio(base, over(base, page, 0.15)),
    };
    for (const [use, value] of Object.entries(checks)) {
      expect(value, `${name} — ${use} = ${value.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(FAMILIES)("%s defines the full family", (name) => {
    for (const suffix of ["", "-foreground", "-border", "-strong"]) {
      expect(vars[`${name}${suffix}`], `--${name}${suffix}`).toBeTruthy();
    }
  });
});
