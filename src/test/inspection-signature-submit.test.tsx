import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const mockUseAuth = vi.fn();
vi.mock("@/context/AuthContext", async () => {
  const actual = await vi.importActual<typeof import("@/context/AuthContext")>(
    "@/context/AuthContext",
  );
  return { ...actual, useAuth: () => mockUseAuth() };
});

const mockUseJob = vi.fn();
vi.mock("@/hooks/useJobs", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useJobs")>("@/hooks/useJobs");
  return { ...actual, useJob: () => mockUseJob(), useSubmitInspection: () => ({ mutateAsync: mocks.submit }) };
});

const mockUseDriverGate = vi.fn();
vi.mock("@/hooks/useDriverGate", () => ({
  useDriverGate: () => mockUseDriverGate(),
}));

import { InspectionFlow } from "@/pages/InspectionFlow";

function job(overrides: Record<string, unknown> = {}) {
  return {
    id: "job-1",
    external_job_number: "AX0001",
    status: "ready_for_pickup",
    vehicle_reg: "AB12CDE",
    driver_id: "driver-profile-assigned",
    inspections: [],
    photos: [],
    has_pickup_inspection: false,
    has_delivery_inspection: false,
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

function renderFlow(type: "pickup" | "delivery" = "pickup") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/inspection/job-1/${type}`]}>
        <Routes>
          <Route path="/inspection/:jobId/:inspectionType" element={<InspectionFlow />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}


const mocks = vi.hoisted(() => ({
  submit: vi.fn(), queue: vi.fn(), upload: vi.fn(), promote: vi.fn(), rollback: vi.fn(),
  attention: vi.fn(), clear: vi.fn(), getJob: vi.fn(),
}));
vi.mock("@/lib/api", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/api")>(),
  getJob: mocks.getJob, rollbackInspectionSubmission: mocks.rollback,
}));
vi.mock("@/lib/autosave", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/autosave")>(),
  loadDraft: () => ({ data: { _currentStep: 5, customer_name: "Test" } }),
}));
vi.mock("@/features/inspection/draftRestore", () => ({ decideDraftRestore: () => "silent" }));
vi.mock("@/features/inspection/inspectionFormConfig", async importOriginal => ({
  ...await importOriginal<typeof import("@/features/inspection/inspectionFormConfig")>(),
  restoreInspectionStep: () => 5, validateBeforeSubmit: () => [],
}));
vi.mock("@/lib/signatureDraft", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/signatureDraft")>(),
  readSignatureDraft: () => ({}), clearSignatureDrafts: mocks.clear,
  signatureToFile: async (_data: unknown, name: string) => new File(["ink"], name),
}));
vi.mock("@/lib/uploadInspectionSignatures", () => ({ uploadInspectionSignatures: mocks.upload }));
vi.mock("@/lib/submitQueue", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/submitQueue")>(),
  enqueueSubmission: mocks.queue, markSubmissionNeedsAttention: mocks.attention,
}));
vi.mock("@/lib/pendingUploads", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/pendingUploads")>(),
  promoteSubmissionSession: mocks.promote, discardSubmissionSession: vi.fn(),
}));
vi.mock("@/lib/pushApi", () => ({ notifyPodSubmitted: vi.fn() }));
vi.mock("@/lib/retryOrchestrator", () => ({ triggerRetry: vi.fn() }));

async function confirmDelivery() {
  renderFlow("delivery");
  const button = await screen.findByTestId("inspection-submit-button");
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
}

describe("delivery submission from a restored review", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuth.mockReturnValue({ canUseGallery: false, user: { id: "u1" } });
    mockUseDriverGate.mockReturnValue({ status: "active", isDriverOnly: false });
    mockUseJob.mockReturnValue({ data: job({ status: "in_transit", has_pickup_inspection: true }) });
    mocks.getJob.mockResolvedValue(job());
    mocks.upload.mockResolvedValue({ driverSigUrl: "driver", customerSigUrl: "customer", needsRetry: false });
    mocks.submit.mockResolvedValue({ inspectionId: "inspection", damageItemIds: [] });
    mocks.promote.mockResolvedValue({ promoted: 0 });
    mocks.queue.mockResolvedValue({ id: "entry" });
  });

  it("queues only the unconfirmed file even when the browser reports online", async () => {
    mocks.upload.mockResolvedValue({ driverSigUrl: "driver", customerSigUrl: null, needsRetry: true });
    await confirmDelivery();
    await waitFor(() => expect(mocks.queue).toHaveBeenCalledWith(expect.objectContaining({
      driverSignatureUrl: "driver", customerSignatureBlob: expect.any(File), driverSignatureBlob: null,
    })));
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it("submits both references and links evidence on success", async () => {
    await confirmDelivery();
    await waitFor(() => expect(mocks.promote).toHaveBeenCalled());
    expect(mocks.submit).toHaveBeenCalledWith(expect.objectContaining({
      inspectionPayload: expect.objectContaining({ driver_signature_url: "driver", customer_signature_url: "customer" }),
    }));
  });

  it("retains a rejected inspection for manual review", async () => {
    mocks.submit.mockRejectedValue(new Error("Rejected"));
    await confirmDelivery();
    await waitFor(() => expect(mocks.attention).toHaveBeenCalledWith("entry", "Rejected"));
  });

  it("rolls back when evidence linkage fails", async () => {
    mocks.promote.mockRejectedValue(new Error("linkage"));
    await confirmDelivery();
    await waitFor(() => expect(mocks.rollback).toHaveBeenCalled());
  });

  it("sends new signatures for a delivery that was reopened", async () => {
    mocks.getJob.mockResolvedValue(job({ status: "delivery_in_progress", has_pickup_inspection: true, has_delivery_inspection: true }));
    await confirmDelivery();
    await waitFor(() => expect(mocks.submit).toHaveBeenCalledWith(expect.objectContaining({
      type: "delivery", inspectionPayload: expect.objectContaining({ driver_signature_url: "driver", customer_signature_url: "customer" }),
    })));
  });

  it("does not upload again if the server has the delivery", async () => {
    mocks.getJob.mockResolvedValue(job({ has_delivery_inspection: true }));
    await confirmDelivery();
    await waitFor(() => expect(mocks.clear).toHaveBeenCalled());
    expect(mocks.upload).not.toHaveBeenCalled();
  });
});
