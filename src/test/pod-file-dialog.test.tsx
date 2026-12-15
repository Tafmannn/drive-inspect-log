// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PodFileDialog } from "@/components/PodFileDialog";

const mocks = vi.hoisted(() => ({ share: vi.fn(), download: vi.fn(), toast: vi.fn() }));
vi.mock("@/lib/podFileDelivery", () => ({ sharePodFile: mocks.share, downloadPodFile: mocks.download }));
vi.mock("@/hooks/use-toast", () => ({ toast: mocks.toast }));

const file = new File(["%PDF-1.4\n%%EOF"], "AXENTRA_POD_AX0063_OV66BKY.pdf", { type: "application/pdf" });

beforeEach(() => {
  mocks.share.mockReset().mockResolvedValue("shared");
  mocks.download.mockReset();
  mocks.toast.mockReset();
});
afterEach(cleanup);

describe("ready POD file dialog", () => {
  it("does not share automatically; sends the actual ready file from a click", async () => {
    const close = vi.fn();
    render(<PodFileDialog file={file} action="share" onClose={close} />);
    expect(mocks.share).not.toHaveBeenCalled();
    expect(screen.getByText(file.name)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Share PDF" }));
    expect(mocks.share).toHaveBeenCalledExactlyOnceWith(file);
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
  });

  it("downloads the named file directly without invoking the share API", () => {
    const close = vi.fn();
    render(<PodFileDialog file={file} action="download" onClose={close} />);
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    expect(mocks.download).toHaveBeenCalledExactlyOnceWith(file);
    expect(mocks.share).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledOnce();
  });

  it("keeps the report ready after cancelled or failed sharing", async () => {
    const close = vi.fn();
    mocks.share.mockResolvedValueOnce("cancelled").mockRejectedValueOnce(new Error("sharing unavailable"));
    render(<PodFileDialog file={file} action="share" onClose={close} />);
    fireEvent.click(screen.getByRole("button", { name: "Share PDF" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Share PDF" })).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "Share PDF" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Download the PDF instead");
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    expect(mocks.download).toHaveBeenCalledWith(file);
  });

  it("explains when the browser falls back to a download", async () => {
    mocks.share.mockResolvedValueOnce("downloaded");
    render(<PodFileDialog file={file} action="share" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Share PDF" }));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining("File sharing is unavailable") })));
  });
});
