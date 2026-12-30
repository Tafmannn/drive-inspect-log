import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { QrDisplayModal } from "@/components/QrDisplayModal";

const link = "https://example.test/confirm?token=fixture-only";
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("renders a QR code locally without requesting an image from another service", () => {
  render(<QrDisplayModal isOpen onClose={vi.fn()} url={link} eventType="delivery" jobRef="TEST" />);
  const code = screen.getByRole("img", { name: "QR Code" });
  expect(code.tagName.toLowerCase()).toBe("svg");
  expect(code.querySelector("path")).toBeTruthy();
  expect(document.querySelector("img, svg image")).toBeNull();
  expect(screen.getByText(link)).toBeInTheDocument();
});

it("does not claim the link was copied if both clipboard methods fail", async () => {
  const copy = vi.fn(() => false);
  const old = Object.getOwnPropertyDescriptor(document, "execCommand");
  Object.defineProperty(document, "execCommand", { configurable: true, value: copy });
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
  try {
    render(<QrDisplayModal isOpen onClose={vi.fn()} url={link} eventType="pickup" jobRef="TEST" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy Link" }));
    await waitFor(() => expect(copy).toHaveBeenCalledWith("copy"));
    expect(screen.queryByText("Copied!")).toBeNull();
    expect(document.querySelector("textarea")).toBeNull();
  } finally {
    if (old) Object.defineProperty(document, "execCommand", old);
    else Reflect.deleteProperty(document, "execCommand");
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});
