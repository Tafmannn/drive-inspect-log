import { describe, expect, it } from "vitest";
import { factText, parseMoneyInput } from "./financeFormat";

describe("factText", () => {
  it("shows scalar pay facts as written", () => {
    expect(factText("7.5")).toBe("7.5");
    expect(factText(3)).toBe("3");
    expect(factText(false)).toBe("false");
  });
  it("uses the placeholder only for a missing fact", () => {
    expect(factText(undefined, "Not recorded")).toBe("Not recorded");
    expect(factText(null, "Not recorded")).toBe("Not recorded");
    expect(factText(0, "Not recorded")).toBe("0");
    expect(factText("")).toBe("");
  });
  it("never renders an object as [object Object]", () => {
    expect(factText({ hours: "2" })).toBe('{"hours":"2"}');
    expect(factText(["a"])).toBe('["a"]');
  });
});

describe("parseMoneyInput", () => {
  it("keeps exact minor units", () => {
    expect(parseMoneyInput("50.15", 2)).toBe("5015");
    expect(parseMoneyInput("50.155", 2)).toBeNull();
  });
});
