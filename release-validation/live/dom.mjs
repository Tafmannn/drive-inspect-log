// Retain the Node 22+ WebSocket transport for live Supabase subscriptions.
import { JSDOM } from "jsdom";
import { afterAll, vi } from "vitest";

const dom = new JSDOM("<!doctype html><body></body>", {
  url: "http://localhost/",
  pretendToBeVisual: true,
});
for (const name of ["window", "document", "HTMLElement", "Node", "MutationObserver"]) {
  vi.stubGlobal(name, dom.window[name]);
}
afterAll(() => {
  vi.unstubAllGlobals();
  dom.window.close();
});
