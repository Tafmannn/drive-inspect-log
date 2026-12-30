// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { customerCharge } from "@/lib/statusConfig";
import { JobAdminControls } from "@/features/jobs/components/JobAdminControls";

vi.mock("@/hooks/useBackLayer", () => ({ BackClosesDialog: () => null }));
afterEach(cleanup);

function setup(status = "assigned", hasInspection = false) {
  const change = vi.fn();
  const abort = vi.fn();
  const remove = vi.fn();
  render(<MemoryRouter><JobAdminControls jobId="job" jobStatus={status} hasInspection={hasInspection}
    onChangeStatus={change} onDelete={remove} onAbort={status === "assigned" ? abort : undefined} /></MemoryRouter>);
  return { change, abort, remove };
}
const click = (name: string) => fireEvent.click(screen.getByText(name));

it.each(["Axentra", "Client"])("records a cancellation by %s without aborting or deleting", async party => {
  const { change, abort, remove } = setup();
  click("Cancel Job");
  expect(screen.getByText(/Customer charge £0/)).toBeTruthy();
  click("Confirm cancellation");
  expect(change).not.toHaveBeenCalled();
  click(party);
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "  Booking withdrawn  " } });
  click("Confirm cancellation");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(change).toHaveBeenCalledTimes(1);
  expect(change).toHaveBeenCalledWith("cancelled", "Cancelled by " + party + " — Booking withdrawn");
  expect(abort).not.toHaveBeenCalled();
  expect(remove).not.toHaveBeenCalled();
});

it("allows backing out and separately aborting", () => {
  const { abort, change } = setup();
  click("Cancel Job");
  click("Client");
  click("Keep job");
  click("Abort Job");
  expect(abort).toHaveBeenCalledOnce();
  expect(change).not.toHaveBeenCalled();
});

it("keeps the selection on failure and permits retry", async () => {
  const { change } = setup("new");
  change.mockRejectedValueOnce(new Error("offline"));
  click("Cancel Job");
  click("Axentra");
  click("Confirm cancellation");
  await screen.findByText("Confirm cancellation");
  click("Confirm cancellation");
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(change).toHaveBeenLastCalledWith("cancelled", "Cancelled by Axentra");
  expect(change).toHaveBeenCalledTimes(2);
});

it.each(["cancelled", "completed", "aborted", "pickup_complete", "in_transit", "delivery_in_progress", "delivery_complete", "pod_ready"])("hides cancellation for %s", status => {
  setup(status);
  expect(screen.queryByText("Cancel Job")).toBeNull();
});

it("does not offer routine cancellation when a pickup is already recorded", () => {
  setup("assigned", true);
  expect(screen.queryByText("Cancel Job")).toBeNull();
});

it("keeps the original quote while displaying a zero customer charge", () => {
  const job = { status: "cancelled", total_price: 240 };
  expect(customerCharge(job)).toBe(0);
  expect(customerCharge({ ...job, status: "assigned" })).toBe(240);
  expect(customerCharge({ status: "cancelled" })).toBe(0);
  expect(customerCharge({ status: "assigned" })).toBeNull();
  setup(job.status);
  expect(screen.queryByText("Edit Job")).toBeNull();
});

it("charges an aborted job its approved fee, never the original quote", () => {
  expect(customerCharge({ status: "aborted", total_price: 240, abort_fee: 60 })).toBe(60);
  expect(customerCharge({ status: "aborted", total_price: 240, abort_fee: 0 })).toBe(0);
  expect(customerCharge({ status: "aborted", total_price: 240, abort_fee: null })).toBeNull();
  expect(customerCharge({ status: "aborted", total_price: 240 })).toBeNull();
  expect(customerCharge({ status: "completed", total_price: 240, abort_fee: 60 })).toBe(240);
});
