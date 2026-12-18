import { describe, it, expect } from "vitest";
import JSZip from "jszip";
import { buildStoredZip, crc32 } from "../../supabase/functions/_shared/storeZip";

const enc = new TextEncoder();

describe("buildStoredZip (server-side invoice pack writer)", () => {
  it("computes the standard CRC-32", () => {
    expect(crc32(enc.encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it("writes an archive JSZip reads back byte for byte, in order, with folders", async () => {
    const binary = new Uint8Array(70_000).map((_, i) => (i * 31) % 256);
    const zipBytes = buildStoredZip([
      { name: "receipts/" },
      { name: "receipts/R01_AX1042_Fuel_54.60.jpg", data: binary },
      { name: "AXENTRA_INV_AX26-1007.pdf", data: enc.encode("%PDF-1.4 invoice") },
      { name: "PODs/" },
      { name: "PODs/POD_AB12_CDE_j1.pdf", data: enc.encode("%PDF-1.4 pod") },
      { name: "empty.txt", data: new Uint8Array(0) },
    ], new Date("2026-12-16T10:20:30Z"));

    const zip = await JSZip.loadAsync(zipBytes);
    expect(Object.keys(zip.files)).toEqual([
      "receipts/", "receipts/R01_AX1042_Fuel_54.60.jpg", "AXENTRA_INV_AX26-1007.pdf", "PODs/", "PODs/POD_AB12_CDE_j1.pdf", "empty.txt",
    ]);
    expect(zip.files["receipts/"].dir).toBe(true);
    expect(await zip.file("receipts/R01_AX1042_Fuel_54.60.jpg")!.async("uint8array")).toEqual(binary);
    expect(await zip.file("AXENTRA_INV_AX26-1007.pdf")!.async("string")).toBe("%PDF-1.4 invoice");
    expect(await zip.file("PODs/POD_AB12_CDE_j1.pdf")!.async("string")).toBe("%PDF-1.4 pod");
    expect(await zip.file("empty.txt")!.async("string")).toBe("");
    expect(zip.files["PODs/POD_AB12_CDE_j1.pdf"].date.toISOString()).toBe("2026-12-16T10:20:30.000Z");
  });

  it("stores files uncompressed, so the archive is only headers bigger than its contents", () => {
    const data = new Uint8Array(10_000);
    const name = "PODs/POD_X_j1.pdf";
    expect(buildStoredZip([{ name, data }]).length).toBe(10_000 + 30 + 46 + 2 * name.length + 22);
  });

  it("refuses unsafe or duplicate paths", () => {
    for (const name of ["", "/abs.pdf", "../up.pdf", "a/../b.pdf", "a\\b.pdf"]) {
      expect(() => buildStoredZip([{ name, data: enc.encode("x") }])).toThrow(/Unsafe/);
    }
    expect(() => buildStoredZip([{ name: "a.pdf", data: enc.encode("1") }, { name: "a.pdf", data: enc.encode("2") }])).toThrow(/Duplicate/);
  });
});
