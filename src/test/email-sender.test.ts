import { describe, expect, it } from "vitest";
import { resolveReplyTo, resolveSender, senderAddress, SENDER_ENV } from "../../supabase/functions/_shared/emailSender";

describe("email sender identity", () => {
  it("parses named and bare addresses", () => {
    expect(senderAddress("Axentra Vehicle Logistics <pod@axentravehicles.com>")).toBe("pod@axentravehicles.com");
    expect(senderAddress("invites@axentravehicles.com")).toBe("invites@axentravehicles.com");
    expect(senderAddress("Axentra <not an address>")).toBeNull();
  });

  it("uses the first configured Axentra sender in priority order", () => {
    expect(resolveSender([undefined, "", "Axentra Vehicle Logistics <pod@axentravehicles.com>"]))
      .toBe("Axentra Vehicle Logistics <pod@axentravehicles.com>");
    expect(resolveSender(["Axentra <invoices@axentravehicles.com>", "Axentra <pod@axentravehicles.com>"]))
      .toBe("Axentra <invoices@axentravehicles.com>");
  });

  it("never falls back to Resend's sandbox sender", () => {
    expect(resolveSender([undefined, ""])).toBeNull();
    expect(resolveSender(["Axentra Vehicle Logistics <onboarding@resend.dev>"])).toBeNull();
    expect(resolveSender(["onboarding@RESEND.dev", "Axentra <pod@axentravehicles.com>"])).toBe("Axentra <pod@axentravehicles.com>");
    expect(resolveSender(["garbage"])).toBeNull();
  });

  it("keeps the existing env priority for each email kind", () => {
    expect(SENDER_ENV.invoice).toEqual(["INVOICE_EMAIL_FROM", "POD_EMAIL_FROM"]);
    expect(SENDER_ENV.pod).toEqual(["POD_EMAIL_FROM"]);
    expect(SENDER_ENV.customer).toEqual(["CUSTOMER_EMAIL_FROM", "POD_EMAIL_FROM", "INVOICE_EMAIL_FROM"]);
    expect(SENDER_ENV.auth).toEqual(["INVITE_EMAIL_FROM", "POD_EMAIL_FROM"]);
  });

  it("resolves a valid reply-to or nothing", () => {
    expect(resolveReplyTo([null, " info@axentravehicles.com "])).toBe("info@axentravehicles.com");
    expect(resolveReplyTo([null, "", "nope"])).toBeNull();
  });

  it("no edge function keeps a resend.dev fallback", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const root = "supabase/functions";
    const offenders = readdirSync(root, { recursive: true })
      .map(String)
      .filter((f) => f.endsWith(".ts") && !f.endsWith("emailSender.ts"))
      .filter((f) => readFileSync(`${root}/${f}`, "utf8").includes("onboarding@resend.dev"));
    expect(offenders).toEqual([]);
  });
});
