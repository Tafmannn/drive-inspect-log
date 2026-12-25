// @vitest-environment jsdom
// Search boxes whose term is kept in the page address must never lose a letter,
// even when the address catches up late (slow phones).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { SearchBox } from "@/features/control/components/shared/SearchBox";
import { useAddressSearch } from "@/features/control/hooks/useAddressSearch";

const write = vi.fn();
function Page({ saved }: { saved: string }) {
  const { search, setSearch, typed } = useAddressSearch(saved, write);
  return (
    <>
      <SearchBox aria-label="Search" value={search} onChange={setSearch} />
      <button onClick={() => write(`view:${typed()}`)}>View</button>
      <button onClick={() => setSearch("")}>Clear</button>
      <p data-testid="results">{search}</p>
    </>
  );
}
const box = () => screen.getByRole("textbox", { name: "Search" });
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const pause = (ms = 250) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => { vi.useFakeTimers(); write.mockClear(); });
afterEach(() => { vi.useRealTimers(); window.history.replaceState(null, "", "/"); });

describe("search kept in the address", () => {
  it("shows the text and the results at once, and writes the address once typing pauses", () => {
    render(<Page saved="" />);
    type("s"); pause(100); type("su"); pause(100); type("sun");
    expect(box()).toHaveValue("sun");
    expect(screen.getByTestId("results")).toHaveTextContent("sun");
    expect(write).not.toHaveBeenCalled();
    pause();
    expect(write.mock.calls).toEqual([["sun"]]);
  });

  it("keeps newer letters when the address catches up late", () => {
    const { rerender } = render(<Page saved="" />);
    type("sun"); pause();
    type("sund");
    rerender(<Page saved="sun" />); // the first write only lands now
    expect(box()).toHaveValue("sund");
    pause();
    expect(write).toHaveBeenLastCalledWith("sund");
  });

  it("lets a link or Back change the box, and drops what was waiting", () => {
    const { rerender } = render(<Page saved="york" />);
    expect(box()).toHaveValue("york");
    type("yorks");
    rerender(<Page saved="hull" />);
    expect(box()).toHaveValue("hull");
    pause();
    expect(write).not.toHaveBeenCalled();
  });

  it("gives a tap on a view the latest text, and doesn't undo that tap afterwards", () => {
    render(<Page saved="" />);
    type("york");
    fireEvent.click(screen.getByText("View"));
    window.history.pushState(null, "", "/?view=active&search=york");
    pause();
    expect(write.mock.calls).toEqual([["view:york"]]);
  });

  it("keeps spaces, clears, and stops when the page closes", () => {
    const { unmount } = render(<Page saved="" />);
    type("demo "); pause();
    expect(box()).toHaveValue("demo ");
    fireEvent.click(screen.getByText("Clear"));
    expect(box()).toHaveValue("");
    unmount(); pause();
    expect(write.mock.calls).toEqual([["demo "]]);
  });
});
