import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Input } from "@/components/ui/input";
import { parseUkDate, ukDate } from "@/lib/formatDisplay";
import { renderInvoiceEmailText } from "../../supabase/functions/_shared/invoiceEmail";

const box = () => screen.getByLabelText("Date") as HTMLInputElement;
const real = () => document.querySelector('input[type="date"]') as HTMLInputElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });

describe("UK date helpers", () => {
  it("formats and parses day first", () => {
    expect(ukDate("2026-12-24T10:00:00Z")).toBe("24/12/2026");
    expect([ukDate(""), ukDate(null), ukDate("No date")]).toEqual(["", null, "No date"]);
    for (const t of ["24/12/2026", "24-12-2026", "24.12.2026", "24122026", "2026-12-24"]) expect(parseUkDate(t)).toBe("2026-12-24");
    expect(parseUkDate("1/2/2026")).toBe("2026-02-01");
    for (const t of ["12/24/2026", "31/02/2026", "24/12/26", "24/12", ""]) expect(parseUkDate(t)).toBe("");
  });
});

describe("invoice email", () => {
  it("writes its dates day first", () => {
    const text = renderInvoiceEmailText({ invoiceNumber: "INV-1", clientName: "A", total: 10, issueDate: "2026-12-24", dueDate: "2027-01-07", downloadHref: "x" });
    expect(text).toContain("Invoice date: 24/12/2026");
    expect(text).toContain("Due date: 07/01/2027");
  });
});

describe("<Input type=\"date\">", () => {
  it("shows DD/MM/YYYY but reports and submits YYYY-MM-DD", () => {
    const onChange = vi.fn();
    render(<form data-testid="f"><label htmlFor="d">Date</label><Input id="d" name="day" type="date" defaultValue="2026-12-24" onChange={(e) => onChange(e.target.value)} /></form>);
    expect(box().value).toBe("24/12/2026");
    type("05/01/2027");
    expect(onChange).toHaveBeenLastCalledWith("2027-01-05");
    expect(new FormData(screen.getByTestId("f") as HTMLFormElement).get("day")).toBe("2027-01-05");
  });

  it("adds slashes while typing, and keeps a half-typed date in a controlled field", () => {
    function Controlled() { const [v, setV] = useState("2026-12-24"); return <><Input aria-label="Date" type="date" value={v} onChange={(e) => setV(e.target.value)} /><output>{v || "none"}</output></>; }
    render(<Controlled />);
    type(""); expect(screen.getByText("none")).toBeInTheDocument();
    type("24"); type("241"); expect(box().value).toBe("24/1");
    type("24/12"); type("24/122"); expect(box().value).toBe("24/12/2");
    type("24/12/2027"); expect(screen.getByText("2027-12-24")).toBeInTheDocument();
  });

  it("follows the calendar and outside changes", () => {
    const { rerender } = render(<Input aria-label="Date" type="date" value="2026-12-24" onChange={() => {}} />);
    rerender(<Input aria-label="Date" type="date" value="2027-03-02" onChange={() => {}} />);
    expect(box().value).toBe("02/03/2027");
    rerender(<Input aria-label="Date" type="date" value="" onChange={() => {}} />);
    expect(box().value).toBe("");
  });

  it("blocks and explains an American or impossible date, and keeps min/max", () => {
    render(<Input aria-label="Date" type="date" min="2026-12-01" required />);
    type("12/24/2026"); fireEvent.blur(box());
    expect(screen.getByText("Enter the date as DD/MM/YYYY.")).toBeVisible();
    expect(box()).toHaveAttribute("aria-invalid", "true");
    expect(real().checkValidity()).toBe(false);
    type("01/11/2026"); expect(real().validity.rangeUnderflow).toBe(true);
    type("24/12/2026"); expect(real().checkValidity()).toBe(true);
    expect(screen.queryByText("Enter the date as DD/MM/YYYY.")).not.toBeInTheDocument();
  });
});
