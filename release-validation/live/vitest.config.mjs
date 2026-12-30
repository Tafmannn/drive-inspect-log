import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react-swc";
import { resolve } from "node:path";

// Dedicated, opt-in integration run. The ordinary offline unit suite remains isolated.
export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@": resolve("src") } },
  test: { environment: "node", setupFiles: ["release-validation/live/dom.mjs"], include: ["release-validation/live/ack.test.jsx"], testTimeout: 125000 },
});
