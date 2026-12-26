/** The desktop Clients pages: what each client needs, what the form saves, and that a failed read is never mistaken for a blank record. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";

const h = vi.hoisted(() => ({ desktop: true }));
vi.mock("@/integrations/supabase/client", () => import("./helpers/deskDb"));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ isAdmin: true, isSuperAdmin: false, user: { id: "me", name: "Alex", email: "a@example.com", roles: ["ADMIN"] } }) }));
vi.mock("@/features/control/hooks/useIsDesktop", () => ({ useIsDesktop: () => h.desktop }));

import { ClientList, ClientPage, ClientSetUp, LinkJobs } from "@/features/control/desktop/clients";
import { billText, byClientNeed, clientFacts, clientLine, clientsHeadline, findClients, owedByClient, type ClientRow } from "@/features/control/desktop/clients/clients";
import { emailText, linkHeadline, looksLikeEmail, suggestionRates } from "@/features/control/desktop/clients/clientWords";
import { clientChanges, clientForm, formProblems } from "@/features/control/desktop/clients/useClientForm";
import { ukToday } from "@/lib/collectionDate";
import { db } from "./helpers/deskDb";
import { address, openDesk } from "./helpers/openDesk";

const TODAY = "2026-11-20";
const row = (id: string, name: string, over: Record<string, unknown> = {}) => ({ id, org_id: "o1", name, company: name, is_active: true, billing_email: "a@example.com", billing_address: "1 Road", payment_terms: "Net 30", created_at: "2026-03-02T09:00:00Z", billing_method: "we_invoice", fuel_policy: "recharged", ...over }) as unknown as ClientRow;
const inv = (client_id: string | null, total: number, due_date: string | null, over = {}) => ({ client_id, total, due_date, status: "sent", document_type: "invoice", is_test: false, ...over });
const bill = (clientId: string, jobs: number, unpriced: number, value: number) => ({ clientId, jobs, unpriced, value });
const ready = (clients: unknown[], selfBilled: unknown[] = []) => ({ clients, selfBilled, unlinked: 0 }) as never;

describe("what each client needs", () => {
  it("puts overdue money first, then missing details, and leaves clients who bill themselves alone", () => {
    const owed = owedByClient([inv("a", 100.1, "2026-11-10"), inv("a", 50.2, "2026-11-19"), inv("b", 20, null), inv(null, 5, "2026-01-01"), inv("c", 99, "2026-01-01", { document_type: "credit_note" })], TODAY);
    expect([owed.byClient.get("a"), owed.unattached]).toEqual([{ count: 2, total: 150.3, late: 2, lateTotal: 150.3, oldestDays: 10 }, 1]);
    expect(owed.byClient.get("b")).toMatchObject({ count: 1, late: 0 });
    const lines = [row("c", "Cy"), row("b", "Bo", { billing_email: null, payment_terms: null }), row("a", "Al"), row("d", "Di", { billing_method: "self_billed", billing_email: null, billing_address: null })].map((r) => clientLine(r, owed.byClient, ready([]))).sort(byClientNeed);
    expect(lines.map((l) => [l.name, l.needs.map((n) => n.text)])).toEqual([["Al", ["£150.30 is overdue"]], ["Bo", ["No email for invoices", "No payment terms"]], ["Cy", []], ["Di", []]]);
    expect(clientsHeadline(lines, { owed: true, bill: true })).toEqual({ title: "Al owes £150.30 that is overdue.", detail: "Bo is missing an email for invoices and payment terms." });
  });
  it("never calls an unread amount nothing, and counts jobs without a price apart", () => {
    const l = clientLine(row("a", "Al"), null, null);
    expect(clientFacts(l).map((f) => f.text)).toEqual(expect.arrayContaining(["What they owe couldn't be checked", "Work to bill couldn't be checked"]));
    expect(clientsHeadline([l], { owed: false, bill: false }).title).toBe("You have 1 current client.");
    expect([billText(undefined).main, billText(bill("a", 2, 1, 80) as never), billText(bill("a", 2, 2, 0) as never)]).toEqual(["Not checked", { main: "£80.00", sub: "2 jobs, 1 job without a price" }, { main: "2 jobs", sub: "No price set" }]);
  });
  it("keeps an archived client who still owes money in view", () => {
    const owed = owedByClient([inv("a", 10, "2026-11-01")], TODAY).byClient;
    const lines = [row("a", "Al", { is_active: false }), row("b", "Bo", { is_active: false }), row("c", "Cy")].map((r) => clientLine(r, owed, ready([])));
    expect([findClients(lines, "active", "").map((l) => l.name), findClients(lines, "archived", "b").map((l) => l.name)]).toEqual([["Al", "Cy"], ["Bo"]]);
  });
  it("says rates, links and emails plainly", () => {
    expect([suggestionRates(undefined), suggestionRates(null)].map((r) => r.text)).toEqual(["Couldn't be checked", "No rates saved"]);
    expect(suggestionRates({ rate_per_mile: 1.4, minimum_charge: 75, agreed_price: null, waiting_rate_per_hour: null, rate_card_active: false } as never).text).toBe("£1.40 a mile and at least £75.00, switched off");
    expect(linkHeadline(3, 1)).toMatchObject({ title: "3 jobs aren't linked to a client.", detail: expect.stringMatching(/^1 of them matches/) });
    expect(emailText({ status: "skipped", skip_reason: "no_portal_users", recipients: [] })).toBe("not sent, nobody can sign in");
  });
});

describe("what the client form saves", () => {
  const r = row("a", "Al", { phone: "1", main_phone: null, notes: "x" });
  const was = clientForm(r, null);
  it("saves only what changed, and keeps the older copies of the phone, address and name in step", () => {
    expect(clientChanges(was, was, r)).toEqual({ client: {}, ratesChanged: false });
    expect(clientChanges(was, { ...was, company: "Al Ltd", main_phone: "2", credit_limit: "500", notes: "" }, r)).toEqual({ client: { company: "Al Ltd", name: "Al Ltd", main_phone: "2", phone: "2", credit_limit: 500, notes: null }, ratesChanged: false });
    expect(clientChanges(was, { ...was, card_mile: "1.4" }, r)).toEqual({ client: {}, ratesChanged: true });
  });
  it("stops an unreadable amount or email", () => {
    expect(formProblems({ ...was, company: " ", billing_email: "nope", rate_value: "-1" })).toEqual(["Add the company name.", "Check the email for invoices.", "The rate must be a number, and not below zero."]);
  });
});

const PAGES = { "/control/clients": <ClientList />, "/control/clients/link-jobs": <LinkJobs />, "/control/clients/:clientId": <ClientPage />, "/control/clients/:clientId/complete": <ClientSetUp /> };
beforeEach(() => {
  db.reset(); h.desktop = true;
  db.tables = { user_profiles: [{ auth_user_id: "me", org_id: "o1" }], clients: [row("c1", "Demo Motors"), row("c2", "Bo Cars", { billing_address: null })] as never, invoices: [inv("c1", 60, "2026-01-01")], jobs: [], client_rate_cards: [] };
  db.invoke.mockResolvedValue({ data: { users: [{ auth_user_id: "p1", email: "pat@example.com", first_name: "Pat", last_name: "Lane", display_name: null, account_status: "active", last_sign_in_at: null }], linked_jobs: 0, client_active: true }, error: null });
});

describe("the desktop Clients pages", () => {
  it("keeps the phone design on a phone", async () => {
    h.desktop = false; openDesk("/control/clients", PAGES);
    expect(await screen.findByText("Touch page")).toBeInTheDocument();
  });
  it("opens on whoever owes money, and says when that couldn't be checked", async () => {
    const { unmount } = openDesk("/control/clients", PAGES);
    expect(await screen.findByRole("heading", { level: 1, name: "Demo Motors owes £60.00 that is overdue." })).toBeInTheDocument();
    unmount(); db.fail.add("invoices"); openDesk("/control/clients", PAGES);
    expect(await screen.findByText(/what each client owes isn't shown/)).toBeInTheDocument();
    expect(screen.queryByText("Nothing owed")).toBeNull();
  });
  it("adds a client with what an invoice needs, then opens the rest of their details", async () => {
    openDesk("/control/clients", PAGES);
    fireEvent.click(await screen.findByRole("button", { name: "New client" }));
    const box = await screen.findByRole("dialog");
    expect(within(box).getByRole("button", { name: "Add client" })).toBeDisabled();
    fireEvent.change(within(box).getByLabelText("Company *"), { target: { value: "New Co" } });
    fireEvent.change(within(box).getByLabelText("Email for invoices *"), { target: { value: "pay@example.com" } });
    fireEvent.change(within(box).getByLabelText("Type of client *"), { target: { value: "dealer" } });
    fireEvent.click(within(box).getByRole("button", { name: "Add client" }));
    await waitFor(() => expect(address()).toMatch(/\/complete\?created=1$/));
    const made = db.writes.find((w) => w.table === "clients" && w.op === "insert")!.row;
    expect((Array.isArray(made) ? made[0] : made)).toMatchObject({ company: "New Co", billing_email: "pay@example.com", client_type: "dealer", payment_terms: null });
  });
  it("saves only the changed detail, and never touches rates it couldn't read", async () => {
    db.fail.add("client_rate_cards"); openDesk("/control/clients/c1/complete", PAGES);
    expect(await screen.findByText(/rates used for price suggestions couldn't be read/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Payment terms"), { target: { value: "Net 14" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(address()).toBe("/control/clients/c1"));
    const saves = db.writes.filter((w) => /clients|client_rate/.test(w.table));
    expect(saves).toHaveLength(1);
    expect(saves[0]).toMatchObject({ op: "update", where: { id: "c1" } });
    expect(Object.keys(saves[0].row as object).filter((k) => k !== "updated_at")).toEqual(["payment_terms"]);
  });
  it("never offers an empty form when the record didn't load", async () => {
    db.fail.add("clients"); openDesk("/control/clients/c1/complete", PAGES);
    expect(await screen.findByText("Unable to load this client's details")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save/ })).toBeNull();
  });
  it("asks before emailing a sign-in link or archiving", async () => {
    openDesk("/control/clients/c1", PAGES);
    fireEvent.click(await screen.findByRole("button", { name: "Send Pat Lane a sign-in link" }));
    const ask = await screen.findByRole("alertdialog");
    expect(ask).toHaveTextContent("A new link goes to pat@example.com now.");
    expect(db.invoke.mock.calls.every(([, o]) => (o as { body: { action: string } }).body.action === "list")).toBe(true);
    fireEvent.click(within(ask).getByRole("button", { name: "Send link" }));
    await waitFor(() => expect(db.invoke).toHaveBeenCalledWith("portal-access", expect.objectContaining({ body: expect.objectContaining({ action: "resend", user_id: "p1" }) })));
    fireEvent.click(screen.getByRole("button", { name: "Archive" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("They still have money owed.");
    expect(db.writes).toEqual([]);
  });
  it("links only the ticked jobs, to the client chosen", async () => {
    const j = (n: number, client_company: string | null) => ({ id: `j${n}`, external_job_number: `AX-${n}`, vehicle_reg: `AB${n}0 CDE`, client_id: null, client_company, client_name: null, client_email: null, status: "completed", created_at: `${ukToday()}T08:00:00Z`, is_hidden: false, is_test: false });
    db.tables.jobs = [j(1, "Demo Motors"), j(2, "Demo Motors"), j(3, null)];
    db.rpc.mockResolvedValue({ data: 1, error: null });
    openDesk("/control/clients/link-jobs", PAGES);
    expect(await screen.findByRole("heading", { level: 1, name: "3 jobs aren't linked to a client." })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: /AB10 CDE/ }));
    expect(db.rpc).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Link 1 job" }));
    await waitFor(() => expect(db.rpc).toHaveBeenCalledWith("link_jobs_to_client", { p_job_ids: ["j2"], p_client_id: "c1" }));
  });
});

describe("an email address that could be right", () => {
  it.each(["accounts@example.com", " a.b@mail.example.co.uk "])("accepts %j", (v) => expect(looksLikeEmail(v)).toBe(true));
  it.each(["", "example.com", "@example.com", "a@", "a@example", "a@.com", "a@example.", "a@b@example.com", "a b@example.com"])("turns down %j", (v) => expect(looksLikeEmail(v)).toBe(false));
});
