import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { navigationLinks } from "@/components/JobActionChoices";

/** Width, height and colour type from a PNG header (6 = with transparency). */
const png = (path: string) => { const b = readFileSync("public" + path); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), color: b[25] }; };

describe("Android install and alert assets", () => {
  const { icons } = JSON.parse(readFileSync("public/manifest.json", "utf8")) as { icons: { src: string; sizes: string; purpose: string }[] };

  it("lists real icons at their stated sizes, including one for Android's cropped shapes", () => {
    for (const i of icons) { expect(existsSync("public" + i.src)).toBe(true); const { w, h } = png(i.src); expect(`${w}x${h}`).toBe(i.sizes); }
    expect(icons.some((i) => i.purpose === "maskable")).toBe(true);
  });

  it("uses a transparent notification badge", () => {
    const src = /badge: "([^"]+)"/.exec(readFileSync("src/service-worker.ts", "utf8"))![1];
    expect([4, 6]).toContain(png(src).color);
  });

  it("offers Apple Maps everywhere except Android", () => {
    const labels = (ua: string) => navigationLinks("M1 1AA", ua).map((l) => l.label);
    expect(labels("Mozilla/5.0 (Linux; Android 14; SM-S911B)")).toEqual(["Google Maps", "Waze"]);
    expect(labels("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)")).toEqual(["Google Maps", "Apple Maps", "Waze"]);
  });
});
