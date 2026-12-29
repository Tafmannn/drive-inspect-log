// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { JobAdminControls } from "@/features/jobs/components/JobAdminControls";

vi.mock("@/hooks/useBackLayer", () => ({ BackClosesDialog: () => null }));
afterEach(cleanup);

function setup(status = "assigned") {
  const change = vi.fn();
  const abort = vi.fn();
  const remove = vi.fn();
  render(<MemoryRouter><JobAdminControls jobId="job" jobStatus={status}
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

it.each(["cancelled", "completed", "aborted"])("hides cancellation for %s", status => {
  setup(status);
  expect(screen.queryByText("Cancel Job")).toBeNull();
});
