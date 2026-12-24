// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { JobWithRelations } from "@/lib/types";
import { generateInvoicePdf, type InvoiceData } from "@/lib/invoicePdf";
import { generatePodPdf } from "@/lib/podPdf";
import { invoiceEmailSubject, renderInvoiceEmailHtml, renderInvoiceEmailText } from "../../supabase/functions/_shared/invoiceEmail";
import { renderActionEmailHtml } from "../../supabase/functions/_shared/actionEmail";

/** Every document an operator other than Axentra sends must carry its own identity only. */
const h = vi.hoisted(() => ({ org: null as Record<string, unknown> | null }));
vi.mock("@/lib/gcsProxyUrl", () => ({ resolveImageUrlAsync: vi.fn(async (u: string) => u) }));
vi.mock("@/lib/resolveSignatureUrlSimple", () => ({ resolveSignatureUrlSimple: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/logger", () => ({ logClientEvent: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: h.org }) }) }) }),
  },
}));

let fetched: string[];
beforeEach(() => {
  fetched = [];
  h.org = null;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => { fetched.push(String(url)); return { ok: false, status: 404 }; }));
});

/** The PDF's content, with compressed streams (invoices use them) unpacked. */
const text = async (b: Blob) => {
  const raw = await new Promise<string>((res) => {
    const r = new FileReader();
    r.onload = () => res(Buffer.from(r.result as ArrayBuffer).toString("latin1"));
    r.readAsArrayBuffer(b);
  });
  return raw.replace(/stream\r?\n([\s\S]*?)\r?\nendstream/g, (all, body: string) => {
    try { return inflateSync(Buffer.from(body, "latin1")).toString("latin1"); } catch { return all; }
  });
};

const invoice: InvoiceData = {
  invoiceNumber: "CJ26-1001", issueDate: "2026-12-20", clientName: "Customer",
  lineItems: [{ description: "Move", quantity: 1, unitPrice: 100 }],
};

describe("invoice PDF", () => {
  it("prints the operator's name when it has no logo, and never asks for the Axentra logo", async () => {
    const pdf = await text(await generateInvoicePdf({ ...invoice, brand: { name: "CJE Transport" } }));
    expect(fetched).toEqual([]);
    expect(pdf).toContain("CJE Transport");
    expect(pdf).not.toMatch(/axentra/i);
  });

  it("tries only the operator's own logo, then falls back to its name", async () => {
    const logoUrl = "https://cje.example/logo.png";
    const pdf = await text(await generateInvoicePdf({ ...invoice, brand: { name: "CJE Transport", logoUrl } }));
    expect(fetched).toEqual([logoUrl]);
    expect(pdf).toContain("CJE Transport");
  });

  it("keeps Axentra's approved logo, whatever is saved on its profile", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await generateInvoicePdf({ ...invoice, brand: { name: "Axentra Vehicles ", logoUrl: "/email/axentra-logo-email.jpg" } });
    expect(fetched).toEqual(["/axentra-logo-lockup.webp", "/axentra-logo.png"]);
  });
});

describe("POD and POC PDF", () => {
  const job = (org_id: string) => ({
    id: "job-1", org_id, external_job_number: "CJ0001", status: "completed", vehicle_reg: "AB12CDE",
    inspections: [{ id: "i1", job_id: "job-1", type: "pickup", inspected_at: "2026-07-12T22:10:00Z" }],
    photos: [], damage_items: [], activity_log: [],
  }) as unknown as JobWithRelations;
  const CJE = "8f993f0c-0000-4000-8000-000000000000";
  const AXENTRA = "a0000000-0000-0000-0000-000000000001";

  it.each(["delivery", "collection"] as const)("names the operator on a %s report without Axentra's logo or contact details", async (kind) => {
    h.org = { name: "CJE Transport", branding_name: null, logo_url: null };
    const pdf = await text(await generatePodPdf(job(CJE), { kind }));
    expect(pdf).toContain("CJE Transport");
    expect(pdf).not.toMatch(/axentra|07577|precision in every move/i);
    expect(fetched.join()).not.toMatch(/axentra/i);
  });

  it("loads the operator's own logo", async () => {
    h.org = { name: "CJE Transport", logo_url: "https://cje.example/logo.png" };
    await generatePodPdf(job(CJE));
    expect(fetched).toContain("https://cje.example/logo.png");
  });

  it("does not name Axentra when another operator's details cannot be read", async () => {
    expect(await text(await generatePodPdf(job(CJE)))).not.toMatch(/axentra|07577/i);
  });

  it("still fills gaps on Axentra's own reports", async () => {
    h.org = { name: "Axentra Vehicles", branding_name: "Axentra Vehicles ", main_contact_email: null, main_contact_phone: null };
    const pdf = await text(await generatePodPdf(job(AXENTRA)));
    expect(pdf).toContain("info@axentravehicles.com");
    expect(pdf).toContain("07577 791633");
    expect(fetched.join()).toContain("/brand/axentra-logo-on-dark.png");
  });
});

describe("emails", () => {
  const operator = { name: "CJE & Sons", primaryColour: "#AA2200", contactEmail: "office@cje.example" };
  const base = { invoiceNumber: "CJ26-1001", clientName: "Customer", total: 100, issueDate: "2026-12-20", dueDate: null, downloadHref: "https://files.example/i.pdf", logoUrl: null };
  const action = { firstName: null, introHtml: "Intro", buttonLabel: "Go", actionLink: "https://app.example/welcome", noteHtml: "Note" };

  it("sends an invoice as the operator", () => {
    const html = renderInvoiceEmailHtml({ ...base, operator });
    const plain = renderInvoiceEmailText({ ...base, operator });
    expect(invoiceEmailSubject("CJ26-1001", null, operator)).toBe("CJE & Sons Invoice CJ26-1001");
    expect(html).toContain("CJE &amp; Sons");
    expect(html).toContain("background:#AA2200");
    expect(plain).toContain("CJE & Sons\noffice@cje.example");
    expect(html + plain).not.toMatch(/axentra/i);
  });

  it("leaves the contact out when the operator has none", () => {
    const bare = { name: "CJE Transport" };
    expect(renderInvoiceEmailHtml({ ...base, operator: bare }) + renderInvoiceEmailText({ ...base, operator: bare })).not.toMatch(/axentra|mailto:|undefined/i);
  });

  it("sends a portal invite as the operator", () => {
    const html = renderActionEmailHtml({ ...action, operator });
    expect(html).toContain("CJE &amp; Sons");
    expect(html).toContain("mailto:office@cje.example");
    expect(html).not.toMatch(/axentra/i);
  });

  it("is unchanged for Axentra, however its name is saved", () => {
    const axentra = { name: "Axentra Vehicles ", primaryColour: "#0052CC", contactEmail: null };
    expect(renderInvoiceEmailHtml({ ...base, operator: axentra })).toBe(renderInvoiceEmailHtml(base));
    expect(renderInvoiceEmailText({ ...base, operator: axentra })).toBe(renderInvoiceEmailText(base));
    expect(renderActionEmailHtml({ ...action, operator: axentra })).toBe(renderActionEmailHtml(action));
    expect(invoiceEmailSubject("AX26-1", null, axentra)).toBe("Axentra Invoice AX26-1");
  });

  it("every function that sends one reads the operator's identity", () => {
    for (const fn of ["send-invoice-email", "invoice-email-queue", "portal-access"]) {
      const src = readFileSync(`supabase/functions/${fn}/index.ts`, "utf8");
      expect(src).toContain('.select("name, branding_name, logo_url, primary_colour, main_contact_email")');
      expect(src).toMatch(/\boperator\b/);
    }
  });
});
