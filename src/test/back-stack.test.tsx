// @vitest-environment jsdom
/** Phone Back button: closes the top layer, then steps back, then leaves. */
import { useState } from "react";
import { describe, it, expect, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BrowserRouter, Route, Routes, useNavigate } from "react-router-dom";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useBackSteps } from "@/hooks/useBackLayer";
import { clearBackLayers } from "@/lib/backStack";

// Let React render as it would in a browser: act() would hold every update
// until the wait ends, so a closed dialog would still look open.
const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const settle = async () => {
  env.IS_REACT_ACT_ENVIRONMENT = false;
  await new Promise((r) => setTimeout(r, 120));
  env.IS_REACT_ACT_ENVIRONMENT = true;
};
const back = async () => { window.history.back(); await settle(); };

function Home() {
  const navigate = useNavigate();
  return <><button onClick={() => navigate("/form")}>start</button><button onClick={() => navigate("/edit")}>edit</button></>;
}
function Form({ busy = false }: { busy?: boolean }) {
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [open, setOpen] = useState(false);
  useBackSteps(step - 1, () => { if (busy) return false; setStep((s) => s - 1); });
  return <>
    <p>step {step}</p>
    <button onClick={() => setStep((s) => s + 1)}>next</button>
    <button onClick={() => setOpen(true)}>open</button>
    <button onClick={() => navigate("/done")}>submit</button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent aria-describedby={undefined} onEscapeKeyDown={(e) => { if (busy) e.preventDefault(); }}>
        <DialogTitle>popup</DialogTitle>
      </DialogContent>
    </Dialog>
  </>;
}
function Edit() {
  const navigate = useNavigate();
  const [dirty, setDirty] = useState(false);
  const [asked, setAsked] = useState(false);
  useBackSteps(dirty ? 1 : 0, () => { setAsked(true); return false; }, true);
  return <>
    <p>editing</p>
    <button onClick={() => setDirty(true)}>change</button>
    <button onClick={() => void clearBackLayers().then(() => navigate("/done", { replace: true }))}>save</button>
    {asked && <p>discard?</p>}
  </>;
}
async function start(busy = false) {
  render(<BrowserRouter><Routes>
    <Route path="/" element={<Home />} />
    <Route path="/form" element={<Form busy={busy} />} />
    <Route path="/edit" element={<Edit />} />
    <Route path="/done" element={<p>done</p>} />
  </Routes></BrowserRouter>);
  fireEvent.click(screen.getByText("start"));
  await settle();
}
const tap = async (name: string) => { fireEvent.click(screen.getByText(name)); await settle(); };

describe("Back button", () => {
  beforeEach(() => { window.history.pushState(null, "", "/"); });

  it("closes a dialog, then goes back a step at a time, then leaves", async () => {
    await start();
    await tap("next"); await tap("next"); await tap("open");
    expect(screen.getByText("popup")).toBeTruthy();
    await back();
    expect(screen.queryByText("popup")).toBeNull();
    expect(screen.getByText("step 3")).toBeTruthy();
    await back(); expect(screen.getByText("step 2")).toBeTruthy();
    await back(); expect(screen.getByText("step 1")).toBeTruthy();
    await back(); expect(screen.getByText("start")).toBeTruthy();
  });

  it("needs no extra Back after a dialog is closed on screen", async () => {
    await start();
    await tap("open");
    fireEvent.click(screen.getByText("Close"));
    await settle();
    await back();
    expect(screen.getByText("start")).toBeTruthy();
  });

  it("stays put while busy", async () => {
    await start(true);
    await tap("next"); await tap("open");
    await back(); await back();
    expect(screen.getByText("popup")).toBeTruthy();
    expect(screen.getByText("step 2")).toBeTruthy();
  });

  it("does not undo a navigation made with steps open", async () => {
    await start();
    await tap("next"); await tap("next"); await tap("submit");
    expect(screen.getByText("done")).toBeTruthy();
    await back();
    await waitFor(() => expect(screen.getByText("step 1")).toBeTruthy());
    await back();
    expect(screen.getByText("start")).toBeTruthy();
  });

  it("asks before leaving unsaved changes, even when Back skips past our entry", async () => {
    await start(); await back(); await tap("edit"); await tap("change");
    await back();
    expect(screen.getByText("discard?")).toBeTruthy();
    window.history.go(-2); await settle();
    expect(screen.getByText("editing")).toBeTruthy();
    window.history.go(-2); await settle();
    expect(screen.getByText("editing")).toBeTruthy();
  });

  it("does not reopen the form after saving", async () => {
    await start(); await back(); await tap("edit"); await tap("change"); await tap("save");
    expect(screen.getByText("done")).toBeTruthy();
    await back();
    expect(screen.getByText("start")).toBeTruthy();
  });

  it("leaves straight away when nothing was changed", async () => {
    await start(); await back(); await tap("edit");
    await back();
    expect(screen.getByText("start")).toBeTruthy();
  });
});
