import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const h = vi.hoisted(() => ({ upload: vi.fn(), insert: vi.fn(), log: vi.fn(), prepare: vi.fn() }));
vi.mock("@/lib/storage", () => ({ storageService: { uploadImage: h.upload } }));
vi.mock("@/lib/api", () => ({ insertPhoto: h.insert, logJobActivity: h.log }));
vi.mock("@/lib/capturedPhoto", () => ({ prepareCapturedPhoto: h.prepare }));

import { AddMissingPhoto } from "@/features/jobs/components/AddMissingPhoto";
import { findMissingPhotos } from "@/features/jobs/lib/missingPhotos";
import { PHOTO_TYPES_BY_INSPECTION } from "@/features/inspection/inspectionFormConfig";

const photosExcept = (skip: string) => PHOTO_TYPES_BY_INSPECTION.pickup
  .filter((p) => p.key !== skip).map((p) => ({ type: p.key as never, url: "https://x/p.jpg" }));
const job = {
  id: "job-1", vehicle_reg: "AB12 CDE",
  inspections: [{ id: "insp-1", type: "pickup" as const, run_id: "run-1" }],
  photos: photosExcept("pickup_exterior_driver_side"),
};

beforeEach(() => {
  vi.resetAllMocks();
  h.prepare.mockImplementation(async (f: File) => f);
  h.upload.mockImplementation(async (_f: File, path: string) => ({ url: `https://x/${path}`, backend: "internal", backendRef: path }));
  h.insert.mockResolvedValue({});
  h.log.mockResolvedValue(undefined);
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
});

const open = () => {
  render(<QueryClientProvider client={new QueryClient()}><AddMissingPhoto job={job} /></QueryClientProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Add missing photo" }));
};
const choose = (type = "image/jpeg") =>
  fireEvent.change(screen.getByLabelText("Photo file"), { target: { files: [new File(["x"], "p.jpg", { type })] } });
const saveButton = () => screen.getByRole("button", { name: "Save photo" });

describe("findMissingPhotos", () => {
  it("lists only gaps in submitted legs", () => {
    expect(findMissingPhotos(job).map((m) => m.key)).toEqual(["pickup_exterior_driver_side"]);
    expect(findMissingPhotos({ inspections: [], photos: [] })).toEqual([]);
  });
  it("counts a photo with no address as missing", () => {
    const photos = [...job.photos, { type: "pickup_exterior_driver_side" as never, url: " " }];
    expect(findMissingPhotos({ ...job, photos })).toHaveLength(1);
  });
});

describe("AddMissingPhoto", () => {
  it("saves to the right inspection and run, as a normal photo, and logs it", async () => {
    open();
    expect(saveButton()).toBeDisabled();
    choose();
    await waitFor(() => expect(saveButton()).toBeEnabled());
    fireEvent.click(saveButton());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(h.insert).toHaveBeenCalledWith(expect.objectContaining({
      job_id: "job-1", inspection_id: "insp-1", run_id: "run-1",
      type: "pickup_exterior_driver_side", label: null,
    }));
    expect(h.log).toHaveBeenCalledWith("job-1", "photo_added_by_admin", undefined, undefined, expect.stringContaining("Driver Side"));
  });

  it("a retry reuses the same path, so it cannot duplicate", async () => {
    h.insert.mockRejectedValueOnce(new Error("offline"));
    open();
    choose();
    await waitFor(() => expect(saveButton()).toBeEnabled());
    fireEvent.click(saveButton());
    expect(await screen.findByRole("alert")).toHaveTextContent(/not saved/);
    fireEvent.click(saveButton());
    await waitFor(() => expect(h.insert).toHaveBeenCalledTimes(2));
    expect(h.upload.mock.calls[0][1]).toBe(h.upload.mock.calls[1][1]);
  });

  it("refuses a file that could not be shown later", async () => {
    open();
    choose("image/heic");
    expect(await screen.findByRole("alert")).toHaveTextContent(/JPG or PNG/);
    expect(saveButton()).toBeDisabled();
  });

  it("a failed history note does not report the photo as failed", async () => {
    h.log.mockRejectedValue(new Error("no"));
    open();
    choose();
    await waitFor(() => expect(saveButton()).toBeEnabled());
    fireEvent.click(saveButton());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
