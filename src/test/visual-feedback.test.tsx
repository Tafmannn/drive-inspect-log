import { describe, expect, it } from "vitest";
import { act, render, screen, fireEvent, cleanup } from "@testing-library/react";
import { Toast, ToastClose, ToastProvider, ToastTitle, ToastViewport } from "@/components/ui/toast";
import { Toaster } from "@/components/ui/toaster";
import { toast } from "@/hooks/use-toast";

describe("Shared Axentra notifications", () => {
  it.each(["destructive", "success", "warning"] as const)("shows a dismissible %s card", (variant) => {
    render(<ToastProvider>
      <Toast variant={variant}><ToastTitle>Receipt status</ToastTitle><ToastClose /></Toast>
      <ToastViewport />
    </ToastProvider>);
    expect(screen.getByText("Receipt status").parentElement).toHaveClass("bg-card");
    const close = screen.getByRole("button", { name: "Dismiss notification" });
    expect(close).toBeVisible();
    fireEvent.click(close);
    expect(screen.queryByText("Receipt status")).toBeNull();
    cleanup();
  });
});


describe("App toast renderer", () => {
  it.each([
    ["warning", "text-warning"],
    ["destructive", "text-destructive"],
    ["success", "text-success"],
    ["default", ""],
  ] as const)("renders and dismisses %s messages without changing their text", (variant, tone) => {
    render(<Toaster />);
    act(() => { toast({ title: "Receipt status", description: "Test message", variant }); });
    const card = screen.getByText("Test message").closest("li");
    expect(card).toHaveTextContent("Receipt status");
    if (tone) expect(card?.querySelector("svg")).toHaveClass(tone);
    else expect(card?.querySelectorAll("svg")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(screen.queryByText("Test message")).toBeNull();
  });
});
