import { describe, it, expect } from "vitest";
import suite, { classify } from "../../release-validation/suites/06-edge-function-authz.mjs";

describe("release-validation suite 06: edge-function authz classifier", () => {
  it("recognises the shared staff gate only when its denial is acted on", () => {
    expect(classify("p", "const denied = await checkStaff(req); if (denied) return denied;").kind).toBe("staff");
    expect(classify("p", 'import { checkStaff } from "../_shared/staffAuth.ts"; fetch("x")').kind).toBe("none");
    expect(classify("p", "const denied = await checkStaff(req); fetch(1)").kind).toBe("none");
  });

  it("accepts a retired stub only if it reaches nothing", () => {
    expect(classify("p", 'serve(() => new Response("", { status: 410 }))').kind).toBe("retired");
    expect(classify("p", 'serve(() => new Response("", { status: 410 })); fetch("x")').kind).toBe("none");
    expect(classify("p", 'createClient(a, b); new Response("", { status: 410 })').kind).toBe("none");
  });

  it("allows public endpoints only by name and only when rate-limited", () => {
    const limited = "const rateLimiter = createIpRateLimiter(h); rateLimiter.check(req);";
    expect(classify("request-password-reset", limited).kind).toBe("public");
    expect(classify("request-password-reset", "serve(() => 1)").kind).toBe("none");
    expect(classify("some-other-fn", limited).kind).toBe("none");
  });

  it("passes every function in the repository (no unauthenticated proxies)", async () => {
    const { checks } = await suite.run({ root: process.cwd() });
    const notPass = checks.filter((c: { status: string }) => c.status !== "PASS");
    expect(notPass).toEqual([]);
    expect(checks.length).toBeGreaterThan(20);
  });
});
