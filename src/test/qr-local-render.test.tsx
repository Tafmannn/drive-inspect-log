import { render, screen, fireEvent, cleanup } from "@testing-library/react";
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

it("selects the link for manual copying when clipboard access is denied", async () => {
  const writeText = vi.fn().mockRejectedValue(new Error("Denied"));
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    render(<QrDisplayModal isOpen onClose={vi.fn()} url={link} eventType="pickup" jobRef="TEST" />);
    fireEvent.click(screen.getByRole("button", { name: "Copy Link" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Copy the link above");
    expect(writeText).toHaveBeenCalledWith(link);
    expect(window.getSelection()?.toString()).toBe(link);
    expect(screen.queryByText("Copied!")).toBeNull();
    expect(document.querySelector("textarea")).toBeNull();
  } finally {
    if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("copies the exact confirmation link after a successful clipboard write", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", Object.create(navigator, { clipboard: { value: { writeText } } }));
  render(<QrDisplayModal isOpen onClose={vi.fn()} url={link} eventType="delivery" jobRef="TEST" />);
  fireEvent.click(screen.getByRole("button", { name: "Copy Link" }));
  expect(await screen.findByText("Copied!")).toBeInTheDocument();
  expect(writeText).toHaveBeenCalledWith(link);
  expect(screen.queryByRole("status")).toBeNull();
});

it.each(["AbortError", "NotAllowedError"])("keeps the confirmation usable after share reports %s", async name => {
  const share = vi.fn().mockRejectedValue(Object.assign(new Error("Unavailable"), { name }));
  vi.stubGlobal("navigator", Object.create(navigator, { share: { value: share } }));
  render(<QrDisplayModal isOpen onClose={vi.fn()} url={link} eventType="pickup" jobRef="TEST" />);
  fireEvent.click(screen.getByRole("button", { name: "Share" }));
  expect(share).toHaveBeenCalledWith(expect.objectContaining({ url: link, title: "Axentra pickup confirmation – TEST" }));
  expect(await screen.findByRole("button", { name: "Copy Link" })).toBeEnabled();
  expect(screen.getByText(link)).toBeVisible();
});
