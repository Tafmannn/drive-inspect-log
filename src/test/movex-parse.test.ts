// Reading Movex's emails and PDFs. The samples follow the real layouts with made-up details.
import { describe, expect, it } from "vitest";
import { dayNear, movexMailKind, parseAccepted, parseCancelled, parseInvoice } from "../../supabase/functions/_shared/movexParse";

const row = (label: string, value: string) => `<tr>\n <td width="140">${label}</td>\n <td>\n  ${value}\n </td></tr>`;
function acceptedHtml(over: Partial<Record<string, string>> = {}, before = "") {
  const v = { id: "2600001", from: "LS1 1AA", to: "M1 1AA", offered: "31 December", delivery: "02 January", price: "&pound;121.98 Including Fuel", ...over };
  return `<html><head><style>td{color:red}</style></head><body><p>Congratulations! Your quote offer has been accepted, and the job is now active.</p>${before}<table>
  ${row("Job ID", v.id)}${row("Username", "lit-test")}${row("No Of Vehicles", '<span style="x">1</span>')}
  ${row("From", `<img src="a.png" align="left" />&nbsp;${v.from}`)}${row("To", `<img src="b.png" />&nbsp;${v.to}`)}
  ${row("Requested Collection Date", "<span style=color:red;>\n\n30 December </span>")}${v.offered ? row("Offered Collection Date", `<span>${v.offered}</span>`) : ""}
  <tr><td style="color:red" colspan="2">Outside of requested range</td></tr>
  ${row("Requested Delivery Date", "02 January")}${row("Offered Delivery Date", v.delivery)}${row("Movement Type", "<b>Internal Transfer</b>")}
  ${row("Driving Distance", "185 Miles")}${row("Fixed Price<br />or quote", "<b>Driven (inc. fuel)</b><br />£99.00 +VAT")}
  ${row("\nActual Price   ", `<b>Driven</b><br />${v.price}`)}</table></body></html>`;
}
const RECEIVED = new Date("2026-12-30T16:47:44Z");

describe("accepted job email", () => {
  it("reads the route, dates and the agreed price, not the dealer's guide price", () => {
    expect(parseAccepted(acceptedHtml(), RECEIVED)).toEqual({
      movex_job_id: "2600001", username: "lit-test", movement_type: "Internal Transfer", from_postcode: "LS1 1AA", to_postcode: "M1 1AA",
      collection_date: "2026-12-31", delivery_date: "2027-01-02", miles: 185, has_release_note: false, agreed_price: 121.98,
    });
  });
  it("notices a release note and tidies a postcode written without its space", () => {
    const read = parseAccepted(acceptedHtml({ from: "NG124DE" }, "<p>Please note that this job contains a release note which is required.</p>"), RECEIVED);
    expect(read).toMatchObject({ has_release_note: true, from_postcode: "NG12 4DE" });
  });
  it("uses the requested date when none was offered, and reads four-figure prices", () => {
    expect(parseAccepted(acceptedHtml({ offered: "", price: "£1,250.00 Including Fuel" }), RECEIVED)).toMatchObject({ collection_date: "2026-12-30", agreed_price: 1250 });
  });
  it.each([
    [{ id: "" }, "NO_JOB_ID"], [{ from: "Leeds" }, "NO_POSTCODES"], [{ price: "To be agreed" }, "NO_PRICE"], [{ offered: "31 Foo" }, "NO_COLLECTION_DATE"],
  ])("refuses an email with something missing instead of guessing (%o)", (over, reason) => {
    expect(() => parseAccepted(acceptedHtml(over), RECEIVED)).toThrow(reason);
  });
  it("refuses other emails that mention a job", () => {
    expect(() => parseAccepted(acceptedHtml().replace("has been accepted", "has been declined"), RECEIVED)).toThrow("NOT_AN_ACCEPTANCE");
  });
  it("picks the year nearest to when the email came", () => {
    expect(dayNear("04 January", new Date("2026-12-30T00:00:00Z"))).toBe("2027-01-04");
    expect(dayNear("30 December", new Date("2027-01-02T00:00:00Z"))).toBe("2026-12-30");
    expect(dayNear("31 February", RECEIVED)).toBeNull();
  });
});

describe("which email is which", () => {
  it.each([
    ["Movex: Your driven quote offer has been accepted!", "accepted"], ["Movex - Paid Invoice", "paid_invoice"], ["Movex: Job (ID: 2600003) Cancelled Successfully", "cancelled"],
    ["Movex: Quote request / Fixed price offer cancelled!", "cancelled"], ["Movex: Your driven quote offer has been declined!", "other"], ["Movex - Payable Invoice", "other"],
    ["Movex Email Alert: New job", "other"], ["Fwd: Movex - Paid Invoice", "other"],
  ])("%s is %s", (subject, kind) => expect(movexMailKind(subject)).toBe(kind));
  it("finds the job a cancellation is about", () => {
    expect(parseCancelled("Movex: Job (ID: 2600003) Cancelled Successfully", "")).toBe("2600003");
    expect(parseCancelled("Movex: Quote request cancelled!", acceptedHtml())).toBe("2600001");
    expect(parseCancelled("Movex: Quote request cancelled!", "<p>Sorry</p>")).toBeNull();
  });
});

const head = (title: string, extra: string) => `WEB: https://portal.movex.co.uk/\n${title}\nMOVEX LOGISTICS LTD\nPAYMENT REFERENCE\nS000001/000002/1300001\n${extra}DUE DATE\nPAID\nJOB CLIENT AMOUNT\n`;
const jobLines = "2600001 TEST MOTORS 24 LEEDS 368.94\nVehicle(s): AA11AAA, BB11BBB\nCollected\nFrom: LS1 1AA\nCollection\nDate: 14 Dec 2026\nDelivered To: M1 1AA\nDelivery Date: 15 Dec 2026\nMiles: 525\n";
const dated = "INVOICE DATE\n18 Dec 2026\nINVOICE NUMBER\n1300001\n";
const pages = [
  `${head("SUMMARY", "")}${jobLines}NET VAT @ 20.00% TOTAL\nJOB COST 368.94 - 368.94\nMOVEX FEE @ 6.00% -22.14 -4.43 -26.57\nTOTAL GBP 342.37`,
  `${head("SELF BILLING INVOICE", dated)}${jobLines}SUBTOTAL 368.94\nTOTAL GBP 368.94`,
  `${head("SALES INVOICE", dated)}${jobLines}MOVEX FEE @ 6.00% 22.14\nVAT @ 20.00% 4.43\nTOTAL GBP 26.57`,
];

describe("paid invoice PDF", () => {
  it("reads both cars, the full amount, the fee and what was paid", () => {
    expect(parseInvoice(pages)).toEqual({
      invoice_number: "1300001", movex_job_id: "2600001", payment_ref: "S000001/000002/1300001", invoice_date: "2026-12-18", collection_date: "2026-12-14",
      delivery_date: "2026-12-15", regs: ["AA11AAA", "BB11BBB"], gross: 368.94, fee: 22.14, fee_vat: 4.43, net: 342.37,
    });
  });
  const change = (i: number, a: string, b: string) => pages.map((p, n) => (n === i ? p.replace(a, b) : p));
  it.each([
    [change(0, "TOTAL GBP 342.37", "TOTAL GBP 352.37"), "TOTALS_DIFFER"], [change(1, "TOTAL GBP 368.94", "TOTAL GBP 300.00"), "TOTALS_DIFFER"],
    [change(2, "TOTAL GBP 26.57", "TOTAL GBP 20.00"), "TOTALS_DIFFER"], [change(0, "DUE DATE\nPAID", "DUE DATE\n30 Jan 2027"), "NOT_PAID"],
    [change(1, "INVOICE NUMBER\n1300001", "INVOICE NUMBER\n1300002"), "INVOICE_NUMBERS_DIFFER"], [change(0, "Vehicle(s): AA11AAA, BB11BBB", "Vehicle(s): "), "NO_REGISTRATION"],
    [change(0, "2600001 TEST", "2600009 OTHER MOTORS 10.00\n2600001 TEST"), "MORE_THAN_ONE_JOB"], [pages.slice(1), "NO_SUMMARY_PAGE"],
  ])("refuses an invoice that doesn't agree with itself (%#)", (input, reason) => expect(() => parseInvoice(input)).toThrow(reason));
});
