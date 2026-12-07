import { describe, it, expect } from "vitest";
import { isPlausibleEmail } from "@/features/jobs/bookingValidation";

describe("isPlausibleEmail", () => {
  it("accepts ordinary addresses", () => {
    for (const s of ["ap@cje.example", "x@y.co.uk", "first.last+tag@mail.example.com"]) expect(isPlausibleEmail(s)).toBe(true);
  });

  it("rejects malformed addresses", () => {
    for (const s of ["", "bad@", "@b.c", "a@b", "a@.b", "a@b.", "a b@c.d", "a@b@c.d", "a@b.c\n"]) expect(isPlausibleEmail(s)).toBe(false);
  });

  it("stays linear on hostile input", () => {
    const start = performance.now();
    isPlausibleEmail("a@" + "a.".repeat(50_000) + "@");
    isPlausibleEmail("a@" + "a.".repeat(50_000));
    expect(performance.now() - start).toBeLessThan(200);
  });
});
