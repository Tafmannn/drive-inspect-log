/**
 * The invoice list and its actions: which actions each status offers, and
 * that each one calls the right operation and reports the outcome.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { InvoiceRecord } from "@/features/invoicing/hooks/useInvoices";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}
// Radix menus / selects call these; jsdom does not implement them.
Element.prototype.scrollIntoView = Element.prototype.scrollIntoView ?? (() => {});
Element.prototype.hasPointerCapture = Element.prototype.hasPointerCapture ?? (() => false);
Element.prototype.releasePointerCapture = Element.prototype.releasePointerCapture ?? (() => {});

const h = vi.hoisted(() => {
  const fn = () => null as unknown as ReturnType<typeof import("vitest").vi.fn>;
  return {
    getInvoicePdf: fn(), markInvoiceSent: fn(), markInvoicePaid: fn(), markInvoiceUnpaid: fn(), cancelInvoice: fn(),
    buildInvoicePack: fn(), emailInvoice: fn(), fetchDelivery: fn(), buildInvoiceDocument: fn(), prepareInvoiceDelivery: fn(), markPreparedInvoiceSent: fn(),
    defer: vi.fn(),
    queueInvoke: vi.fn(),
    downloads: [] as string[],
    toasts: [] as { title?: string; description?: string; variant?: string }[],
    changed: [] as string[],
  };
});

vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: (...a: unknown[]) => h.queueInvoke(...a) } } }));
vi.mock("@/features/invoicing/api/invoiceCorrectionRequests", () => ({ deferInvoiceCorrection: (...a: unknown[]) => h.defer(...a) }));
vi.mock("@/hooks/use-toast", () => ({ toast: (t: { title?: string }) => h.toasts.push(t) }));
vi.mock("@/features/invoicing/api/invoiceLifecycle", () => ({
  PAYMENT_METHODS: [
    { value: "bank_transfer", label: "Bank transfer" },
    { value: "cash", label: "Cash" },
  ],
  getInvoicePdf: (...a: unknown[]) => h.getInvoicePdf(...a),
  markInvoiceSent: (...a: unknown[]) => h.markInvoiceSent(...a),
  markInvoicePaid: (...a: unknown[]) => h.markInvoicePaid(...a),
  markInvoiceUnpaid: (...a: unknown[]) => h.markInvoiceUnpaid(...a),
  cancelInvoice: (...a: unknown[]) => h.cancelInvoice(...a),
}));
vi.mock("@/features/invoicing/api/receiptExport", () => ({
  buildInvoicePack: (...a: unknown[]) => h.buildInvoicePack(...a),
  downloadBlob: (_b: Blob, name: string) => h.downloads.push(name),
}));
vi.mock("@/features/invoicing/api/invoiceDelivery", () => ({
  buildCompleteInvoiceDelivery: (...a: unknown[]) => h.buildInvoicePack(...a),
  prepareInvoiceDelivery: (...a: unknown[]) => h.prepareInvoiceDelivery(...a),
  markPreparedInvoiceSent: (...a: unknown[]) => h.markPreparedInvoiceSent(...a),
}));
vi.mock("@/features/invoicing/api/emailInvoice", () => ({
  emailInvoice: (...a: unknown[]) => h.emailInvoice(...a),
  fetchInvoiceEmailDelivery: (...a: unknown[]) => h.fetchDelivery(...a),
}));
vi.mock("@/features/invoicing/api/invoiceDocument", () => ({
  buildInvoiceDocument: (...a: unknown[]) => h.buildInvoiceDocument(...a),
}));
vi.mock("@/components/PodEmailConfirmDialog", () => ({
  PodEmailConfirmDialog: (p: { open: boolean; sending: boolean; sendingNote?: string; defaultEmail: string; documentLabel: string; onConfirm: (e: string) => void; onOpenChange: (o: boolean) => void }) =>
    p.open ? (
      <div role="dialog" aria-label="email">
        <p>{p.documentLabel}</p>
        {p.sending && <p role="status">{p.sendingNote}</p>}
        <button onClick={() => p.onConfirm(p.defaultEmail || "typed@client.example")}>Send email</button>
        <button onClick={() => p.onOpenChange(false)}>Close email</button>
      </div>
    ) : null,
}));

import { useInvoiceActions } from "@/features/invoicing/hooks/useInvoiceActions";
import { InvoiceList, InvoiceStatusBadge } from "@/features/invoicing/components/InvoiceList";

const SETTINGS = { orgId: "org-1", vatRegistered: false, business: { name: "Axentra" } };

function inv(over: Partial<InvoiceRecord> & { invoice_number: string }): InvoiceRecord {
  return {
    id: over.invoice_number, client_name: "Chris", client_company: "CJE Transport", client_email: "ap@cje.example",
    client_address: null, issue_date: "2026-11-01", due_date: "2099-01-01", payment_terms: null, line_items: [],
    subtotal: 100, vat_rate: 0, vat_amount: 0, total: 100, notes: null, status: "draft", created_at: "2026-11-01",
    document_type: "invoice",
    ...over,
  };
}

function Harness({ invoices, settings = SETTINGS, loading = false, onReinvoice }: { invoices: InvoiceRecord[] | undefined; settings?: typeof SETTINGS | null; loading?: boolean; onReinvoice?: (inv: InvoiceRecord) => void }) {
  const { actions, isBusy, dialogs } = useInvoiceActions(settings, { onChanged: (id) => h.changed.push(id) });
  return (
    <>
      <InvoiceList invoices={invoices} isLoading={loading} actions={actions} isBusy={isBusy} onReinvoice={onReinvoice} />
      {dialogs}
    </>
  );
}

function renderList(invoices: InvoiceRecord[] | undefined, extra: { settings?: typeof SETTINGS | null; loading?: boolean; onReinvoice?: (inv: InvoiceRecord) => void } = {}): ReactNode {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}>
      <Harness invoices={invoices} {...extra} />
    </QueryClientProvider>,
  );
  return null;
}

/** Open a row's "more actions" menu and return the menu element. */
async function openMenu(number: string) {
  const trigger = screen.getByRole("button", { name: `More actions for ${number}` });
  fireEvent.keyDown(trigger, { key: "Enter" });
  return within(await screen.findByRole("menu"));
}

async function choose(number: string, item: RegExp) {
  const menu = await openMenu(number);
  fireEvent.click(menu.getByRole("menuitem", { name: item }));
}

beforeEach(() => {
  h.queueInvoke.mockReset().mockResolvedValue({ data: { version: 0 }, error: null });
  const blob = new Blob(["pdf"]);
  h.getInvoicePdf = vi.fn().mockResolvedValue(blob);
  h.markInvoiceSent = vi.fn().mockResolvedValue(undefined);
  h.markPreparedInvoiceSent = vi.fn().mockResolvedValue(undefined);
  h.prepareInvoiceDelivery = vi.fn().mockResolvedValue("org-1/prepared.pdf");
  h.markInvoicePaid = vi.fn().mockResolvedValue(undefined);
  h.markInvoiceUnpaid = vi.fn().mockResolvedValue(undefined);
  h.cancelInvoice = vi.fn().mockResolvedValue(null);
  h.defer.mockReset().mockResolvedValue("request-1");
  h.buildInvoicePack = vi.fn().mockResolvedValue({ blob, fileName: "invoice_pack_X.zip", succeeded: 2, failed: [] });
  h.emailInvoice = vi.fn().mockResolvedValue({ recipient: "ap@cje.example", pdfPath: "p" });
  h.fetchDelivery = vi.fn().mockResolvedValue([]);
  h.buildInvoiceDocument = vi.fn().mockResolvedValue({ invoiceNumber: "X", lineItems: [] });
  h.downloads = [];
  h.toasts = [];
  h.changed = [];
});

describe("InvoiceList", () => {
  it("shows loading and empty states", () => {
    renderList(undefined, { loading: true });
    expect(screen.getByText("Loading invoices…")).toBeTruthy();
  });

  it("shows the empty state", () => {
    renderList([]);
    expect(screen.getByText("No invoices created yet.")).toBeTruthy();
  });

  it("labels each document's status, deriving overdue, and shows the detail that goes with it", () => {
    renderList([
      inv({ invoice_number: "AX-DRAFT" }),
      inv({ invoice_number: "AX-SENT", status: "sent", client_ref: "PO-9" }),
      inv({ invoice_number: "AX-LATE", status: "sent", due_date: "2020-01-01" }),
      inv({ invoice_number: "AX-PAID", status: "paid", paid_at: "2026-11-20" }),
      inv({ invoice_number: "AX-GONE", status: "cancelled", cancel_reason: "Wrong PO" }),
      inv({ invoice_number: "CN26-0001", status: "sent", document_type: "credit_note", total: -100, due_date: null }),
    ]);
    const badge = (n: string) => within(screen.getByText(n).closest("tr")!).getAllByText(/Draft|Sent|Overdue|Paid|Cancelled|Credit note/)[0].textContent;
    expect([badge("AX-DRAFT"), badge("AX-SENT"), badge("AX-LATE"), badge("AX-PAID"), badge("AX-GONE"), badge("CN26-0001")]).toEqual([
      "Draft", "Sent", "Overdue", "Paid", "Cancelled", "Credit note",
    ]);
    expect(screen.getByText("PO PO-9")).toBeTruthy();
    expect(screen.getByText("Paid 20/11/2026")).toBeTruthy();
    expect(screen.getByText("Wrong PO")).toBeTruthy();
    expect(screen.getByText("-£100.00")).toBeTruthy();
  });

  it("offers only the actions each status allows", async () => {
    renderList([
      inv({ invoice_number: "AX-DRAFT" }),
      inv({ invoice_number: "AX-SENT", status: "sent" }),
      inv({ invoice_number: "AX-PAID", status: "paid" }),
      inv({ invoice_number: "AX-GONE", status: "cancelled" }),
      inv({ invoice_number: "CN26-0001", status: "sent", document_type: "credit_note" }),
    ]);
    const items = async (n: string) => {
      const menu = await openMenu(n);
      const names = menu.getAllByRole("menuitem").map((i) => i.textContent);
      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      return names;
    };
    expect(await items("AX-DRAFT")).toEqual(["Download pack (PDF + receipt files)", "Email to client", "Mark as sent", "Cancel invoice…"]);
    expect(await items("AX-SENT")).toEqual(["Download pack (PDF + receipt files)", "Email to client", "Check email delivery", "Record payment", "Cancel invoice…"]);
    expect(await items("AX-PAID")).toEqual(["Download pack (PDF + receipt files)", "Email to client", "Check email delivery", "Undo payment", "Cancel invoice…"]);
    expect(await items("AX-GONE")).toEqual(["Download pack (PDF + receipt files)"]);
    expect(await items("CN26-0001")).toEqual(["Email to client", "Check email delivery"]);
  });

  it("offers re-invoicing on a cancelled invoice (never on a live one or a credit note)", async () => {
    const onReinvoice = vi.fn();
    renderList(
      [
        inv({ invoice_number: "AX-SENT", status: "sent" }),
        inv({ invoice_number: "AX-GONE", status: "cancelled" }),
        inv({ invoice_number: "CN26-0001", status: "cancelled", document_type: "credit_note" }),
      ],
      { onReinvoice },
    );
    const names = async (n: string) => {
      const menu = await openMenu(n);
      const out = menu.queryAllByRole("menuitem").map((i) => i.textContent);
      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      return out;
    };
    expect(await names("AX-SENT")).not.toContain("Re-invoice these jobs");
    expect(await names("CN26-0001")).not.toContain("Re-invoice these jobs");
    await choose("AX-GONE", /Re-invoice these jobs/);
    expect(onReinvoice).toHaveBeenCalledWith(expect.objectContaining({ invoice_number: "AX-GONE" }));
  });

  it("a self-billed record (the client's own paid invoice) offers only download and cancel", async () => {
    renderList([inv({ invoice_number: "MVX-7781", status: "paid", self_billed: true })], { onReinvoice: vi.fn() });
    expect(within(screen.getByText("MVX-7781").closest("tr")!).getByText("Self-billed")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download MVX-7781" })).toBeTruthy(); // their PDF
    const menu = await openMenu("MVX-7781");
    expect(menu.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Cancel this record…"]);
  });

  it("renders a status badge on its own (success card)", () => {
    render(<InvoiceStatusBadge invoice={inv({ invoice_number: "A", status: "paid" })} />);
    expect(screen.getByText("Paid")).toBeTruthy();
  });
});

describe("invoice actions", () => {
  it("downloads the PDF under its invoice file name", async () => {
    renderList([inv({ invoice_number: "AX26-1007", status: "sent" })]);
    fireEvent.click(screen.getByRole("button", { name: "Download AX26-1007" }));
    await waitFor(() => expect(h.downloads).toEqual(["AXENTRA_INV_AX26-1007.pdf"]));
    expect(h.getInvoicePdf).toHaveBeenCalledWith(expect.objectContaining({ id: "AX26-1007" }), SETTINGS);
  });

  it("reports a failed download", async () => {
    h.getInvoicePdf.mockRejectedValue(new Error("storage offline"));
    renderList([inv({ invoice_number: "AX26-1007" })]);
    fireEvent.click(screen.getByRole("button", { name: "Download AX26-1007" }));
    await waitFor(() => expect(h.toasts[0]).toMatchObject({ title: "Download failed", description: "storage offline", variant: "destructive" }));
  });

  it("downloads the pack, and flags missing receipts", async () => {
    renderList([inv({ invoice_number: "AX26-1007", status: "sent" })]);
    await choose("AX26-1007", /Download pack/);
    await waitFor(() => expect(h.downloads).toEqual(["invoice_pack_X.zip"]));
    expect(h.toasts[0]).toMatchObject({ title: "Invoice pack downloaded", description: "PDF + 2 receipt files" });

    h.buildInvoicePack.mockResolvedValue({ blob: new Blob(), fileName: "p.zip", succeeded: 1, failed: ["R02 (no receipt on file)"] });
    await choose("AX26-1007", /Download pack/);
    await waitFor(() => expect(h.toasts).toHaveLength(2));
    expect(h.toasts[1]).toMatchObject({ title: "Pack downloaded — 1 receipt missing", variant: "destructive" });
  });

  it("marks a draft as sent and refreshes", async () => {
    renderList([inv({ invoice_number: "AX26-1007" })]);
    await choose("AX26-1007", /Mark as sent/);
    await waitFor(() => expect(h.markPreparedInvoiceSent).toHaveBeenCalledWith(expect.objectContaining({ id: "AX26-1007" }), "org-1", SETTINGS, expect.any(Function)));
    expect(h.changed).toEqual(["AX26-1007"]);
    expect(h.toasts[0].title).toBe("Marked as sent");
  });

  it("will not issue an invoice before the organisation settings have loaded", async () => {
    renderList([inv({ invoice_number: "AX26-1007" })], { settings: null });
    await choose("AX26-1007", /Mark as sent/);
    await waitFor(() => expect(h.toasts[0]).toMatchObject({ title: "Could not mark as sent" }));
    expect(h.markPreparedInvoiceSent).not.toHaveBeenCalled();
  });

  it("records a payment with the entered date, method and reference", async () => {
    renderList([inv({ invoice_number: "AX26-1007", status: "sent" })]);
    await choose("AX26-1007", /Record payment/);
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Date received"), { target: { value: "2026-11-20" } });
    fireEvent.change(dialog.getByLabelText("Reference (optional)"), { target: { value: "FPS 123" } });
    fireEvent.click(dialog.getByRole("button", { name: "Record payment" }));

    await waitFor(() => expect(h.markInvoicePaid).toHaveBeenCalledWith("AX26-1007", { paidAt: "2026-11-20", method: "bank_transfer", reference: "FPS 123" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(h.toasts[0].title).toBe("Payment recorded");
  });

  it("keeps the payment dialog open when recording fails", async () => {
    h.markInvoicePaid.mockRejectedValue(new Error("Only a sent invoice can be marked as paid."));
    renderList([inv({ invoice_number: "AX26-1007", status: "sent" })]);
    await choose("AX26-1007", /Record payment/);
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Record payment" }));
    await waitFor(() => expect(h.toasts[0]).toMatchObject({ title: "Could not record the payment" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(dialog.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("undoes a payment", async () => {
    renderList([inv({ invoice_number: "AX26-1007", status: "paid" })]);
    await choose("AX26-1007", /Undo payment/);
    await waitFor(() => expect(h.markInvoiceUnpaid).toHaveBeenCalledWith("AX26-1007"));
    expect(h.toasts[0].title).toBe("Payment removed");
  });

  it("cancels a draft only once a reason is given, with no credit note", async () => {
    renderList([inv({ invoice_number: "AX26-1007" })]);
    await choose("AX26-1007", /Cancel invoice/);
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/never issued, so it is cancelled without a credit note/)).toBeTruthy();
    const confirm = dialog.getByRole("button", { name: "Cancel draft" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(dialog.getByLabelText("Reason"), { target: { value: "Created by mistake" } });
    fireEvent.click(confirm);

    await waitFor(() => expect(h.cancelInvoice).toHaveBeenCalledWith("AX26-1007", "Created by mistake", false, "draft", 100));
    await waitFor(() => expect(h.toasts[0].title).toBe("Draft invoice cancelled"));
  });

  it("cancels an issued invoice with a credit note, and warns about a refund when it was paid", async () => {
    h.cancelInvoice.mockResolvedValue("cn-1");
    renderList([inv({ invoice_number: "AX26-1007", status: "paid" })]);
    await choose("AX26-1007", /Cancel invoice/);
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText(/cancelled with a credit note for the full amount/)).toBeTruthy();
    expect(dialog.getByText(/refund the client separately/)).toBeTruthy();
    fireEvent.change(dialog.getByLabelText("Reason"), { target: { value: "Wrong PO" } });
    const creditButton = dialog.getByRole("button", { name: "Cancel and raise credit note" }) as HTMLButtonElement;
    expect(creditButton.disabled).toBe(true);
    fireEvent.click(dialog.getByRole("checkbox", { name: /I authorise creation/ }));
    expect(creditButton.disabled).toBe(false);
    fireEvent.click(creditButton);
    await waitFor(() => expect(h.cancelInvoice).toHaveBeenCalledWith("AX26-1007", "Wrong PO", true, "paid", 100));
    await waitFor(() => expect(h.toasts[0].title).toBe("Invoice cancelled — credit note raised"));
    expect(h.changed).toEqual(["AX26-1007"]);
  });

  it("defers an issued invoice correction for review without cancelling or crediting", async () => {
    renderList([inv({ invoice_number: "AX26-1007", status: "sent" })]);
    await choose("AX26-1007", /Cancel invoice/);
    const dialog = within(await screen.findByRole("dialog"));
    const later = dialog.getByRole("button", { name: "Review later" }) as HTMLButtonElement;
    expect(later.disabled).toBe(true);
    fireEvent.change(dialog.getByLabelText("Reason"), { target: { value: "  Check PO with client  " } });
    expect(later.disabled).toBe(false);
    fireEvent.click(later);

    await waitFor(() => expect(h.defer).toHaveBeenCalledWith({ invoiceId: "AX26-1007", reason: "Check PO with client" }));
    expect(h.cancelInvoice).not.toHaveBeenCalled();
    await waitFor(() => expect(h.toasts[0]).toMatchObject({
      title: "Correction saved for review",
      description: "The original invoice and balances are unchanged.",
    }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("reports a failed deferral and leaves the invoice untouched", async () => {
    h.defer.mockRejectedValue(new Error("CORRECTION_ALREADY_PENDING"));
    renderList([inv({ invoice_number: "AX26-1007", status: "paid" })]);
    await choose("AX26-1007", /Cancel invoice/);
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.change(dialog.getByLabelText("Reason"), { target: { value: "Duplicate" } });
    fireEvent.click(dialog.getByRole("button", { name: "Review later" }));
    await waitFor(() => expect(h.toasts[0]).toMatchObject({ title: "Could not save correction", variant: "destructive" }));
    expect(h.cancelInvoice).not.toHaveBeenCalled();
  });

  it("offers no deferral for a draft (nothing was issued)", async () => {
    renderList([inv({ invoice_number: "AX26-1007" })]);
    await choose("AX26-1007", /Cancel invoice/);
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.queryByRole("button", { name: "Review later" })).toBeNull();
  });

  it("keeps the invoice when the cancel dialog is dismissed", async () => {
    renderList([inv({ invoice_number: "AX26-1007" })]);
    await choose("AX26-1007", /Cancel invoice/);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Keep invoice" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(h.cancelInvoice).not.toHaveBeenCalled();
  });

  it("emails a prepared draft without rebuilding the document (which issues it)", async () => {
    renderList([inv({ invoice_number: "AX26-1007" })]);
    await choose("AX26-1007", /Email to client/);
    fireEvent.click(await screen.findByText("Send email"));

    await waitFor(() => expect(h.emailInvoice).toHaveBeenCalled());
    expect(h.buildInvoiceDocument).not.toHaveBeenCalled();
    expect(h.emailInvoice.mock.calls[0][0]).toMatchObject({ invoiceId: "AX26-1007", orgId: "org-1", to: "ap@cje.example", storedPdfPath: "org-1/prepared.pdf", sendAttemptId: expect.stringMatching(/^[A-Za-z0-9-]{8,64}$/) });
    await waitFor(() => expect(h.toasts[0]).toMatchObject({ title: "Invoice email accepted", description: expect.stringContaining("AX26-1007 accepted for delivery to ap@cje.example.") }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("saves the durable send request and closes the dialog while pack rendering is still running", async () => {
    let request: Record<string, unknown> | null = null;
    let finish: (path: string) => void = () => {};
    h.prepareInvoiceDelivery = vi.fn(() => new Promise<string>(resolve => { finish = resolve; }));
    h.queueInvoke.mockImplementation(async (_name, { body }) => {
      if (body.action === "capability") return { data: { version: 1 }, error: null };
      if (body.action === "list") return { data: { requests: request ? [request] : [] }, error: null };
      if (body.action === "enqueue") {
        request = { id:"queue-1", invoice_id:"AX26-1007", status:"awaiting_pack", recipient:body.to, error_code:null };
        return { data: { request }, error: null };
      }
      return { data:{ queued:true }, error:null };
    });
    renderList([inv({ invoice_number: "AX26-1007" })]);
    await choose("AX26-1007", /Email to client/);
    fireEvent.click(await screen.findByText("Send email"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(h.prepareInvoiceDelivery).toHaveBeenCalledTimes(1);
    expect(h.emailInvoice).not.toHaveBeenCalled();
    expect(await screen.findByText("Preparing email pack")).toBeTruthy();
    finish("org-1/prepared.pdf");
    await waitFor(() => expect(h.queueInvoke).toHaveBeenCalledWith("invoice-email-queue", { body: { action:"kick", orgId:"org-1", id:"queue-1" } }));
  });

  it("does not fall back to direct email when enqueue returns an uncertain result", async () => {
    h.queueInvoke.mockImplementation(async (_name, { body }) =>
      body.action === "capability" ? { data:{ version:1 },error:null }
        : body.action === "list" ? { data:{ requests:[] },error:null }
          : { data:null,error:new Error("network interrupted") });
    renderList([inv({ invoice_number:"AX26-1007" })]);
    await choose("AX26-1007", /Email to client/);
    fireEvent.click(await screen.findByText("Send email"));
    await waitFor(() => expect(h.toasts[0]).toMatchObject({ title:"Invoice email failed", description:expect.stringContaining("could not be confirmed") }));
    expect(h.emailInvoice).not.toHaveBeenCalled();
    expect(h.prepareInvoiceDelivery).not.toHaveBeenCalled();
  });

  it.each([
    ["queued", "Email queued", "The server is handling the saved request."],
    ["review_required", "Email needs review", "Do not send again until the provider record is checked."],
    ["failed", "Email failed", "Review the error before retrying."],
  ])("reports queue state %s without polling provider delivery", async (status, label, hint) => {
    const request = { id:"queue-1", invoice_id:"AX26-1007", status, recipient:"ap@cje.example", error_code:null };
    h.queueInvoke.mockImplementation(async (_name, { body }) => {
      if (body.action === "capability") return { data:{ version:1 },error:null };
      if (body.action === "list") return { data:{ requests:[request] },error:null };
      return { data:null,error:new Error("unexpected action") };
    });
    renderList([inv({ invoice_number:"AX26-1007" })]);
    expect(await screen.findByText(label)).toBeTruthy();
    await choose("AX26-1007", /Check email delivery/);
    await waitFor(() => expect(h.toasts[0]).toMatchObject({ title:label,description:expect.stringContaining(hint) }));
    expect(h.fetchDelivery).not.toHaveBeenCalled();
  });

  it("locks the relevant invoice actions until the queued email is cancelled", async () => {
    let status = "queued";
    h.queueInvoke.mockImplementation(async (_name, { body }) => {
      if (body.action === "capability") return { data:{ version:1 },error:null };
      if (body.action === "list") return { data:{ requests:[{ id:"queue-1",invoice_id:"AX26-1007",status,recipient:"ap@cje.example" }] },error:null };
      if (body.action === "cancel") { status="cancelled"; return { data:{ cancelled:true },error:null }; }
      return { data:null,error:new Error("unexpected action") };
    });
    renderList([inv({ invoice_number:"AX26-1007" })]);
    expect(await screen.findByText("Email queued")).toBeTruthy();
    const menu = await openMenu("AX26-1007");
    expect(menu.getByRole("menuitem",{ name:"Email to client" }).getAttribute("aria-disabled")).toBe("true");
    expect(menu.getByRole("menuitem",{ name:"Mark as sent" }).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(menu.getByRole("menuitem",{ name:"Cancel queued email" }));
    await waitFor(() => expect(h.queueInvoke).toHaveBeenCalledWith("invoice-email-queue",{ body:{action:"cancel",orgId:"org-1",id:"queue-1"} }));
    expect(await screen.findByText("Email request cancelled")).toBeTruthy();
    await waitFor(() => expect(h.toasts[0]?.title).toBe("Queued email cancelled"));
    expect(h.emailInvoice).not.toHaveBeenCalled();
  });

  it("gives each confirm-dialog opening its own send attempt id", async () => {
    renderList([inv({ invoice_number: "AX26-1007", status: "sent" })]);
    await choose("AX26-1007", /Email to client/);
    fireEvent.click(await screen.findByText("Send email"));
    await waitFor(() => expect(h.emailInvoice).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await choose("AX26-1007", /Email to client/);
    fireEvent.click(await screen.findByText("Send email"));
    await waitFor(() => expect(h.emailInvoice).toHaveBeenCalledTimes(2));
    expect(h.emailInvoice.mock.calls[0][0].sendAttemptId).not.toBe(h.emailInvoice.mock.calls[1][0].sendAttemptId);
  });

  it("reports a bounce from the email provider without touching the invoice", async () => {
    h.fetchDelivery = vi.fn().mockResolvedValue([
      { sentAt: "2026-11-30T11:26:57Z", recipient: "typo@gmail.com", providerId: "p1", lastEvent: "bounced", state: "failed", hint: "Bounced — the address is likely wrong." },
    ]);
    renderList([inv({ invoice_number: "AX26-1011", status: "sent" })]);
    await choose("AX26-1011", /Check email delivery/);
    await waitFor(() => expect(h.toasts[0]).toMatchObject({ title: "AX26-1011: Delivery failed", variant: "destructive", description: expect.stringContaining("typo@gmail.com") }));
    expect(h.fetchDelivery).toHaveBeenCalledWith("AX26-1011");
    expect(h.markInvoiceSent).not.toHaveBeenCalled();
    expect(h.cancelInvoice).not.toHaveBeenCalled();
    expect(h.changed).toEqual([]);
  });

  it("says so when no delivery has been recorded", async () => {
    renderList([inv({ invoice_number: "AX26-1000", status: "sent" })]);
    await choose("AX26-1000", /Check email delivery/);
    await waitFor(() => expect(h.toasts[0]).toMatchObject({ title: "No email delivery recorded" }));
  });

  it("shows what the pack build is doing while it runs", async () => {
    let finish: () => void = () => {};
    h.prepareInvoiceDelivery = vi.fn((_i: unknown, _o: unknown, _s: unknown, progress: (m: string) => void) => {
      progress("Building POD 2 of 5 (AB12 CDE)…");
      return new Promise<string>((resolve) => { finish = () => resolve("org-1/prepared.pdf"); });
    });
    renderList([inv({ invoice_number: "AX26-1007" })]);
    await choose("AX26-1007", /Email to client/);
    fireEvent.click(await screen.findByText("Send email"));
    expect(await screen.findByText(/Building POD 2 of 5 \(AB12 CDE\)… This can take a minute/)).toBeTruthy();
    finish();
    await waitFor(() => expect(h.emailInvoice).toHaveBeenCalled());
  });

  it("does not email a draft when pack preparation fails", async () => {
    h.prepareInvoiceDelivery.mockRejectedValue(new Error("Invoice pack incomplete: R01"));
    renderList([inv({ invoice_number: "AX26-1007" })]);
    await choose("AX26-1007", /Email to client/);
    fireEvent.click(await screen.findByText("Send email"));
    await waitFor(() => expect(h.toasts[0]).toMatchObject({ title: "Invoice email failed", description: "Invoice pack incomplete: R01" }));
    expect(h.emailInvoice).not.toHaveBeenCalled();
  });

  it("re-sends an issued invoice using its stored PDF, never a re-render with receipts", async () => {
    renderList([inv({ invoice_number: "AX26-1007", status: "sent", pdf_url: "org-1/AXENTRA_INV_AX26-1007.pdf" })]);
    await choose("AX26-1007", /Email to client/);
    fireEvent.click(await screen.findByText("Send email"));
    await waitFor(() => expect(h.emailInvoice).toHaveBeenCalled());
    expect(h.emailInvoice.mock.calls[0][0]).toMatchObject({ storedPdfPath: "org-1/AXENTRA_INV_AX26-1007.pdf" });
    expect(h.buildInvoiceDocument).not.toHaveBeenCalled();
  });

  it("reports a failed email and leaves the dialog open to retry", async () => {
    h.emailInvoice.mockRejectedValue(new Error("EMAIL_SEND_FAILED"));
    renderList([inv({ invoice_number: "AX26-1007" })]);
    await choose("AX26-1007", /Email to client/);
    fireEvent.click(await screen.findByText("Send email"));
    await waitFor(() => expect(h.toasts[0]).toMatchObject({ title: "Invoice email failed", description: "EMAIL_SEND_FAILED" }));
    expect(screen.getByRole("dialog", { name: "email" })).toBeTruthy();
    fireEvent.click(screen.getByText("Close email"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
