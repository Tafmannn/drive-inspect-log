/**
 * Read the invoices and expenses the accounts reports are built from.
 * Org-scoped by RLS, like every other export.
 */
import { supabase } from "@/integrations/supabase/client";
import type { ReceiptRef } from "@/features/invoicing/lib/invoiceMath";
import { INVOICE_LIST_COLUMNS, type InvoiceRecord } from "@/features/invoicing/hooks/useInvoices";
import type { AccountExpense, AccountInvoice, Period } from "../lib/accountsReports";

export interface AccountsData {
  /** Every invoice and credit note (all dates): needed for aged debt and the VAT threshold. */
  invoices: AccountInvoice[];
  /** The raw rows behind `invoices`, for rendering PDFs into the pack. */
  invoiceRecords: InvoiceRecord[];
  /** Expenses dated inside the period. */
  expenses: AccountExpense[];
  /** Receipt files per expense id, for the pack's Receipts folder. */
  receipts: Map<string, ReceiptRef[]>;
}

const MAX_ROWS = 5000;

function toAccountInvoice(r: InvoiceRecord, numbersById: Map<string, string>): AccountInvoice {
  return {
    id: r.id,
    invoice_number: r.invoice_number,
    document_type: r.document_type ?? "invoice",
    status: r.status,
    issue_date: (r.issue_date || r.created_at).slice(0, 10),
    due_date: r.due_date,
    sent_at: r.sent_at ?? null,
    paid_at: r.paid_at ?? null,
    payment_method: r.payment_method ?? null,
    payment_reference: r.payment_reference ?? null,
    client_id: r.client_id ?? null,
    client_name: r.client_name,
    client_company: r.client_company,
    client_email: r.client_email,
    client_address: r.client_address,
    client_ref: r.client_ref ?? null,
    subtotal: Number(r.subtotal ?? 0),
    expenses_total: Number(r.expenses_total ?? 0),
    vat_rate: r.vat_rate == null ? null : Number(r.vat_rate),
    vat_amount: r.vat_amount == null ? null : Number(r.vat_amount),
    total: Number(r.total ?? 0),
    vat_registered: r.vat_registered ?? null,
    line_items: r.line_items,
    cancel_reason: r.cancel_reason ?? null,
    credits_invoice_number: r.credits_invoice_id ? numbersById.get(r.credits_invoice_id) ?? null : null,
  };
}

interface ExpenseRow {
  id: string;
  date: string;
  category: string;
  supplier: string | null;
  label: string | null;
  notes: string | null;
  amount: number;
  vat_amount: number | null;
  jobs: { external_job_number: string | null; vehicle_reg: string | null; driver_name: string | null } | null;
  expense_receipts: { url: string; backend: string | null; backend_ref: string | null; created_at: string }[] | null;
  invoice_expenses: { voided: boolean; amount_charged: number; invoices: { invoice_number: string } | null }[] | null;
}

interface MovexFeeRow { id: string; invoice_number: string; invoice_date: string; regs: string[]; fee_amount: number; fee_vat_amount: number; pdf_path: string }

/** Movex keeps its fee from each payment and invoices us for it, so it is a cost like any other. */
export function movexFeeExpense(r: MovexFeeRow): AccountExpense {
  return {
    id: r.id, date: r.invoice_date, category: "Platform fees", supplier: "Movex Logistics Ltd", label: `Fee on invoice ${r.invoice_number}`,
    notes: "Kept by Movex from the payment. The fee invoice is page 3 of their PDF.",
    amount: Math.round((Number(r.fee_amount) + Number(r.fee_vat_amount)) * 100) / 100, vat_amount: Number(r.fee_vat_amount),
    job_ref: null, vehicle_reg: r.regs.join(", "), driver_name: null, invoiced_on: null, amount_recharged: null,
    receipt_count: 1,
  };
}

async function fetchMovexFees(period: Pick<Period, "from" | "to">): Promise<{ expenses: AccountExpense[]; receipts: Map<string, ReceiptRef[]> }> {
  const { data, error } = await supabase.from("movex_invoices" as never)
    .select("id, invoice_number, invoice_date, regs, fee_amount, fee_vat_amount, pdf_path")
    .eq("status", "recorded").gte("invoice_date", period.from).lte("invoice_date", period.to).order("invoice_date").limit(MAX_ROWS);
  // Before the Movex import is installed there are no fees. Any other failure must not quietly drop a cost.
  if (error?.code === "PGRST205" || error?.code === "42P01") return { expenses: [], receipts: new Map() };
  if (error) throw new Error(`Could not load Movex fees: ${error.message}`);
  const rows = ((data ?? []) as unknown as MovexFeeRow[]).filter((r) => Number(r.fee_amount) > 0);
  const receipts = new Map<string, ReceiptRef[]>();
  if (rows.length) {
    const signed = await supabase.storage.from("invoice-pdfs").createSignedUrls(rows.map((r) => r.pdf_path), 60 * 60);
    // An empty link is reported by the pack as a file it could not download, so a missing PDF is never silent.
    rows.forEach((r, i) => receipts.set(r.id, [{ url: signed.data?.[i]?.signedUrl ?? "", backend: null, backend_ref: null }]));
  }
  return { expenses: rows.map(movexFeeExpense), receipts };
}

export async function fetchAccountsData(period: Pick<Period, "from" | "to">): Promise<AccountsData> {
  const [invoiceResult, expenseResult] = await Promise.all([
    supabase.from("invoices").select(INVOICE_LIST_COLUMNS).eq("is_test", false).order("issue_date", { ascending: true }).limit(MAX_ROWS),
    supabase
      .from("expenses")
      .select(
        "id, date, category, supplier, label, notes, amount, vat_amount, " +
          "jobs(external_job_number, vehicle_reg, driver_name), " +
          "expense_receipts(url, backend, backend_ref, created_at), " +
          "invoice_expenses(voided, amount_charged, invoices(invoice_number))",
      )
      .eq("is_hidden", false)
      .eq("is_test", false)
      .gte("date", period.from)
      .lte("date", period.to)
      .order("date", { ascending: true })
      .limit(MAX_ROWS),
  ]);
  if (invoiceResult.error) throw new Error(`Could not load invoices: ${invoiceResult.error.message}`);
  if (expenseResult.error) throw new Error(`Could not load expenses: ${expenseResult.error.message}`);

  const movex = await fetchMovexFees(period);

  const invoiceRecords = (invoiceResult.data ?? []) as unknown as InvoiceRecord[];
  const numbersById = new Map(invoiceRecords.map((r) => [r.id, r.invoice_number]));

  const receipts = new Map<string, ReceiptRef[]>();
  const expenses = ((expenseResult.data ?? []) as unknown as ExpenseRow[]).map((e): AccountExpense => {
    const files = [...(e.expense_receipts ?? [])]
      .filter((r) => !!r.url)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
    receipts.set(e.id, files.map((r) => ({ url: r.url, backend: r.backend, backend_ref: r.backend_ref })));
    // The live (non-cancelled) invoice this expense was recharged on, if any.
    const billed = (e.invoice_expenses ?? []).find((l) => !l.voided);
    return {
      id: e.id,
      date: e.date,
      category: e.category,
      supplier: e.supplier,
      label: e.label,
      notes: e.notes,
      amount: Number(e.amount),
      vat_amount: e.vat_amount == null ? null : Number(e.vat_amount),
      job_ref: e.jobs?.external_job_number ?? null,
      vehicle_reg: e.jobs?.vehicle_reg ?? null,
      driver_name: e.jobs?.driver_name ?? null,
      invoiced_on: billed?.invoices?.invoice_number ?? null,
      amount_recharged: billed ? Number(billed.amount_charged) : null,
      receipt_count: files.length,
    };
  });

  for (const [id, files] of movex.receipts) receipts.set(id, files);

  return {
    invoices: invoiceRecords.map((r) => toAccountInvoice(r, numbersById)),
    invoiceRecords,
    expenses: [...expenses, ...movex.expenses].sort((a, b) => a.date.localeCompare(b.date)),
    receipts,
  };
}
