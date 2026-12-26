/** Opens desktop pages at an address, with the address shown so a test can read where a link went. */
import type { ReactNode } from "react";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { Toaster } from "@/components/ui/toaster";
import { BySize } from "@/features/control/desktop/BySize";

const Where = () => { const l = useLocation(); return <output data-testid="address">{l.pathname + l.search + l.hash}</output>; };
export const address = () => document.querySelector("[data-testid=address]")!.textContent;
export function openDesk(path: string, pages: Record<string, ReactNode>) {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Where /><Toaster />
        <Routes>{Object.entries(pages).map(([p, el]) => <Route key={p} path={p} element={<BySize touch={<p>Touch page</p>} desktop={el} />} />)}<Route path="*" element={null} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
