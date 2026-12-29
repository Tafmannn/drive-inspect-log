import { it, expect } from "vitest";
import { displayJobNumber } from "./displayJobNumber";

it("keeps the assigned number including leading zeroes, then falls back to readable details", () => {
  expect(displayJobNumber(" AX0097 ", "AB12 CDE")).toBe("AX0097");
  expect(displayJobNumber(" ", "AB12 CDE")).toBe("AB12 CDE");
  expect(displayJobNumber(null)).toBe("Number unavailable");
});
