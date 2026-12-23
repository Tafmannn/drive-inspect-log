// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { ThemeProvider } from "next-themes";

import { ThemeToggle } from "@/components/ThemeToggle";
import { ThemeSync } from "@/hooks/useThemeMode";

function renderToggle() {
  return render(
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem>
      <ThemeToggle />
    </ThemeProvider>,
  );
}

describe("ThemeSync (whole app)", () => {
  const original = window.matchMedia;
  const phoneDark = () => {
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
      matches: q.includes("prefers-color-scheme: dark"), media: q,
      addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
    }));
  };
  const renderApp = () => render(
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem enableColorScheme={false}>
      <ThemeSync /><ThemeToggle />
    </ThemeProvider>,
  );
  const scheme = () => document.querySelector('meta[name="color-scheme"]')?.getAttribute("content");
  beforeEach(() => {
    window.localStorage.clear();
    document.head.innerHTML = '<meta name="color-scheme" content="only light">';
  });
  afterEach(() => { window.matchMedia = original; window.localStorage.clear(); });

  it("follows a dark phone when nothing was chosen, and blocks recolouring", async () => {
    phoneDark();
    renderApp();
    await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(true));
    expect(scheme()).toBe("only dark");
    expect(screen.getByRole("radio", { name: /dark/i }).getAttribute("aria-checked")).toBe("true");
  });

  it("keeps an explicit Light choice on a dark phone", async () => {
    phoneDark();
    renderApp();
    fireEvent.click(screen.getByRole("radio", { name: /light/i }));
    await waitFor(() => expect(document.documentElement.classList.contains("dark")).toBe(false));
    expect(scheme()).toBe("only light");
  });
});

describe("ThemeToggle", () => {
  it("offers Light, Dark and follow-system options", () => {
    renderToggle();
    expect(screen.getByRole("radio", { name: /light/i })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /dark/i })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /auto/i })).toBeTruthy();
  });

  it("selecting Dark applies the dark class to <html> and persists", async () => {
    renderToggle();
    fireEvent.click(screen.getByRole("radio", { name: /dark/i }));
    await waitFor(() => {
      expect(document.documentElement.classList.contains("dark")).toBe(true);
    });
    expect(window.localStorage.getItem("theme")).toBe("dark");
  });

  it("switching back to Light removes the dark class", async () => {
    renderToggle();
    fireEvent.click(screen.getByRole("radio", { name: /dark/i }));
    await waitFor(() =>
      expect(document.documentElement.classList.contains("dark")).toBe(true),
    );
    fireEvent.click(screen.getByRole("radio", { name: /light/i }));
    await waitFor(() =>
      expect(document.documentElement.classList.contains("dark")).toBe(false),
    );
    expect(window.localStorage.getItem("theme")).toBe("light");
  });

  // vi.useFakeTimers() and @testing-library's waitFor (which polls on REAL
  // timers) don't mix — waitFor would hang until its own timeout. Instead we
  // fireEvent (auto-wrapped in act) then explicitly flush pending effects
  // via act(async () => advanceTimersByTimeAsync(0)) before asserting.
  describe("Auto mode (phone dark mode, else time of day)", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    async function flush(ms = 0) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    }

    it("applies light during daytime hours", async () => {
      vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0)); // noon
      renderToggle();
      fireEvent.click(screen.getByRole("radio", { name: /auto/i }));
      await flush();
      expect(document.documentElement.classList.contains("dark")).toBe(false);
      expect(window.localStorage.getItem("axentra-theme-mode")).toBe("auto");
    });

    it("applies dark during evening/night hours", async () => {
      vi.setSystemTime(new Date(2026, 0, 1, 22, 0, 0)); // 10pm
      renderToggle();
      fireEvent.click(screen.getByRole("radio", { name: /auto/i }));
      await flush();
      expect(document.documentElement.classList.contains("dark")).toBe(true);
    });

    it("re-evaluates as time passes into the evening, without reselecting", async () => {
      vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0)); // noon
      renderToggle();
      fireEvent.click(screen.getByRole("radio", { name: /auto/i }));
      await flush();
      expect(document.documentElement.classList.contains("dark")).toBe(false);

      // Advance the clock into the evening and let the periodic re-check fire.
      vi.setSystemTime(new Date(2026, 0, 1, 21, 0, 0)); // 9pm
      await flush(5 * 60 * 1000);
      expect(document.documentElement.classList.contains("dark")).toBe(true);
    });

    function mockOsDark(dark: boolean) {
      const listeners: Array<() => void> = [];
      const mql = {
        get matches() { return dark; },
        media: "(prefers-color-scheme: dark)",
        addEventListener: vi.fn((_: string, cb: () => void) => listeners.push(cb)),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
        onchange: null,
      };
      window.matchMedia = vi.fn().mockImplementation((q: string) =>
        q.includes("prefers-color-scheme: dark") ? mql : { ...mql, matches: false, media: q },
      );
      return {
        setDark(next: boolean) {
          dark = next;
          listeners.forEach((cb) => cb());
        },
      };
    }

    it("is dark at midday when the phone is in dark mode (avoids Android force-dark)", async () => {
      const original = window.matchMedia;
      mockOsDark(true);
      try {
        vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0)); // noon
        renderToggle();
        fireEvent.click(screen.getByRole("radio", { name: /auto/i }));
        await flush();
        expect(document.documentElement.classList.contains("dark")).toBe(true);
      } finally {
        window.matchMedia = original;
      }
    });

    it("stays light at midday when the phone is in light mode", async () => {
      const original = window.matchMedia;
      mockOsDark(false);
      try {
        vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0)); // noon
        renderToggle();
        fireEvent.click(screen.getByRole("radio", { name: /auto/i }));
        await flush();
        expect(document.documentElement.classList.contains("dark")).toBe(false);
      } finally {
        window.matchMedia = original;
      }
    });

    it("switches live when the phone's dark mode is turned on", async () => {
      const original = window.matchMedia;
      const os = mockOsDark(false);
      try {
        vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0)); // noon
        renderToggle();
        fireEvent.click(screen.getByRole("radio", { name: /auto/i }));
        await flush();
        expect(document.documentElement.classList.contains("dark")).toBe(false);
        await act(async () => os.setDark(true));
        await flush();
        expect(document.documentElement.classList.contains("dark")).toBe(true);
      } finally {
        window.matchMedia = original;
      }
    });

    it("falls back to the clock when the browser can't report dark mode", async () => {
      const original = window.matchMedia;
      try {
        vi.setSystemTime(new Date(2026, 0, 1, 22, 0, 0)); // 10pm
        renderToggle();
        await flush();
        // Break matchMedia only after next-themes has mounted.
        window.matchMedia = vi.fn(() => {
          throw new Error("matchMedia unsupported");
        }) as unknown as typeof window.matchMedia;
        fireEvent.click(screen.getByRole("radio", { name: /auto/i }));
        await flush();
        expect(document.documentElement.classList.contains("dark")).toBe(true);
      } finally {
        window.matchMedia = original;
      }
    });

    it("keeps working when the browser can't watch for dark-mode changes", async () => {
      const original = window.matchMedia;
      mockOsDark(true);
      const mocked = window.matchMedia;
      window.matchMedia = vi.fn((q: string) => {
        const m = (mocked as unknown as (q: string) => MediaQueryList)(q);
        return { ...m, matches: m.matches, addEventListener: () => { throw new Error("unsupported"); } };
      }) as unknown as typeof window.matchMedia;
      try {
        vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0)); // noon
        renderToggle();
        fireEvent.click(screen.getByRole("radio", { name: /auto/i }));
        await flush();
        expect(document.documentElement.classList.contains("dark")).toBe(true);
      } finally {
        window.matchMedia = original;
      }
    });

    it("Light mode stays light even when the phone is dark", async () => {
      const original = window.matchMedia;
      mockOsDark(true);
      try {
        vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0));
        renderToggle();
        fireEvent.click(screen.getByRole("radio", { name: /light/i }));
        await flush();
        expect(document.documentElement.classList.contains("dark")).toBe(false);
      } finally {
        window.matchMedia = original;
      }
    });
  });
});
