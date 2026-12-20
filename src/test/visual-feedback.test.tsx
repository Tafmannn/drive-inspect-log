import { describe, expect, it } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { Toast, ToastClose, ToastProvider, ToastTitle, ToastViewport } from "@/components/ui/toast";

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
