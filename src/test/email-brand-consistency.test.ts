import { describe, expect, it } from "vitest";
import { renderEmailBrandHeader, emailBrandColour } from "../../supabase/functions/_shared/emailBrand";
import { renderInvoiceEmailHtml } from "../../supabase/functions/_shared/invoiceEmail";
import { renderActionEmailHtml } from "../../supabase/functions/_shared/actionEmail";
import { renderPodEmail, resolveLightEmailLogoUrl } from "../../supabase/functions/_shared/podEmail";
import { renderStatementEmail } from "../../supabase/functions/_shared/statementEmail";
import { renderStatusEmail } from "../../supabase/functions/_shared/customerStatusEmail";

const app = "https://axentra-app.vercel.app";
const logoUrl = app + "/axentra-logo.png";
const operator = { name: "Axentra Vehicles", logoUrl, primaryColour: "#0052CC" };
const header = renderEmailBrandHeader(operator.name, logoUrl);
const link = app + "/example";

describe("Shared Axentra transactional identity", () => {
  const invoice = renderInvoiceEmailHtml({ invoiceNumber: "AX-123", clientName: "Example", total: 150, issueDate: "2026-11-25", dueDate: null, downloadHref: link, packHref: link, logoUrl });
  const action = renderActionEmailHtml({ firstName: "Example", introHtml: "Test", buttonLabel: "Continue", actionLink: link, noteHtml: "Test note", logoUrl });
  const statusEmails = (["collected", "delivered", "aborted"] as const).map(event => ({ label: event, html: renderStatusEmail({ event, operator, job: { reg: "AB12CDE" }, portalUrl: link }).html }));
  const reportEmails = (["collection", "delivery"] as const).map(kind => ({ label: kind, html: renderPodEmail({ kind, operator, job: { ref: "AX-1", reg: "AB12CDE" }, podUrl: link }).html }));
  const statement = renderStatementEmail({ operator: { ...operator, contactEmail: "pay@example.test" }, reference: "3F8A21C4" });
  it.each([{ label: "pay statement", html: statement.html }, { label: "invoice", html: invoice }, { label: "account action", html: action }, ...statusEmails, ...reportEmails])("$label uses the identical logo header and palette", ({ html }) => {
    expect(html).toContain(header);
    expect(html).toContain("#F4F7FA");
    expect(html).toContain("#172F52");
    expect(html).not.toMatch(/#111827|#f9fafb|#F6F8FB|#E3E8EF/i);
    expect(html).toContain('max-width:480px');
  });
  it("fills every main button with navy, and never puts white text on the lighter accent", () => {
    for (const html of [invoice, action, ...statusEmails.map(e => e.html), ...reportEmails.map(e => e.html)]) {
      expect(html).toMatch(/background(?:-color)?:#172F52/);
      expect(html).not.toMatch(/background(?:-color)?:#2B7DC9/);
    }
  });
  it("sends the pay statement with its reference and contact, and no other company's name", () => {
    expect(statement.subject).toBe("Your Axentra pay statement");
    expect(statement.text).toContain("Contact Axentra Vehicles at pay@example.test and quote 3F8A21C4.");
    const other = renderStatementEmail({ operator: { name: "A & B <Haulage>" }, reference: "X" });
    expect(other.subject).toBe("Your A & B <Haulage> pay statement");
    expect(other.html).toContain("A &amp; B &lt;Haulage&gt;");
    expect(other.html + other.text).not.toMatch(/axentra/i);
  });
  it("uses the canonical light mark even when Axentra has its old logo configured", () => {
    expect(resolveLightEmailLogoUrl("Axentra Vehicles ", "/email/axentra-logo-email.jpg", app)).toBe(logoUrl);
    expect(resolveLightEmailLogoUrl("Axentra", null, app)).toBe(logoUrl);
    expect(emailBrandColour("Axentra", "#0052CC")).toBe("#2B7DC9");
  });
  it("preserves third-party branding rather than showing the Axentra mark", () => {
    expect(resolveLightEmailLogoUrl("Another Operator", "https://example.com/logo.png", app)).toBe("https://example.com/logo.png");
    expect(resolveLightEmailLogoUrl("Another Operator", null, app)).toBeNull();
    expect(emailBrandColour("Another Operator", "#123456")).toBe("#123456");
    const custom = renderEmailBrandHeader("Another Operator", "https://example.com/logo.png");
    expect(custom).toContain("Another Operator");
    expect(custom).not.toContain("AXENTRA");
  });
  it("has a readable logo fallback and rejects unsafe image URLs", () => {
    const fallback = renderEmailBrandHeader("Axentra", "javascript:alert(1)");
    expect(fallback).toContain("AXENTRA");
    expect(fallback).not.toContain("<img");
  });
});
