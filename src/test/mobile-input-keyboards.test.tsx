import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Input } from "@/components/ui/input";

describe("Mobile keyboard hints on the shared Input", () => {
  it.each([
    { type: "number", expected: "numeric" },
    { type: "number", step: 1, expected: "numeric" },
    { type: "number", step: "2", expected: "numeric" },
    { type: "number", step: 0.01, expected: "decimal" },
    { type: "number", step: "0.01", expected: "decimal" },
    { type: "number", step: "any", expected: "decimal" },
    { type: "tel", expected: "tel" },
    { type: "email", expected: "email" },
    { type: "url", expected: "url" },
  ])("uses $expected for $type (step=$step)", ({ type, step, expected }) => {
    render(<Input aria-label="Field" type={type} step={step} />);
    expect(screen.getByLabelText("Field")).toHaveAttribute("inputmode", expected);
    expect(screen.getByLabelText("Field")).toHaveAttribute("type", type);
  });

  it.each(["text", "time", "password", "file", "checkbox", "range"])(
    "leaves native %s controls unchanged", (type) => {
      render(<Input aria-label="Field" type={type} />);
      expect(screen.getByLabelText("Field")).not.toHaveAttribute("inputmode");
    },
  );

  it("uses the number pad for UK dates", () => {
    render(<Input aria-label="Field" type="date" />);
    expect(screen.getByLabelText("Field")).toHaveAttribute("inputmode", "numeric");
  });

  it("preserves explicit field hints and native numeric constraints", () => {
    render(<Input aria-label="Price" type="number" inputMode="decimal" min={0} max={500} step={1} defaultValue="15" />);
    const field = screen.getByLabelText("Price") as HTMLInputElement;
    expect(field).toHaveAttribute("inputmode", "decimal");
    expect(field).toHaveAttribute("step", "1");
    expect(field).toHaveAttribute("min", "0");
    expect(field).toHaveAttribute("max", "500");
    expect(field.value).toBe("15");
    fireEvent.change(field, { target: { value: "501" } });
    expect(field.validity.rangeOverflow).toBe(true);
  });

  it("keeps phone numbers as strings, including leading zero and international prefix", () => {
    const onChange = vi.fn();
    const ref = createRef<HTMLInputElement>();
    render(<Input aria-label="Phone" ref={ref} type="tel" defaultValue="07700900000" onChange={(e) => onChange(e.target.value)} />);
    const field = screen.getByLabelText("Phone") as HTMLInputElement;
    expect(ref.current).toBe(field);
    expect(field.value).toBe("07700900000");
    fireEvent.change(field, { target: { value: "+44 7700 900000" } });
    expect(onChange).toHaveBeenCalledWith("+44 7700 900000");
    expect(field.value).toBe("+44 7700 900000");
  });

  it("preserves leading zeros on numeric identifiers without turning them into numbers", () => {
    render(<Input aria-label="Account number" inputMode="numeric" defaultValue="00123456" />);
    const field = screen.getByLabelText("Account number") as HTMLInputElement;
    expect(field.type).toBe("text");
    expect(field).toHaveAttribute("inputmode", "numeric");
    expect(field.value).toBe("00123456");
  });

  it("does not force number entry on vehicle registrations, postcodes or mixed references", () => {
    render(<><Input aria-label="Registration" defaultValue="AB12 CDE" /><Input aria-label="Postcode" defaultValue="WF11 0AA" /><Input aria-label="PO" defaultValue="PO-123" /></>);
    for (const label of ["Registration", "Postcode", "PO"]) {
      expect(screen.getByLabelText(label)).not.toHaveAttribute("inputmode");
    }
  });
});
