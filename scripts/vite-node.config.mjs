// For command-line scripts that reuse pure modules from src/ and never open a
// connection (scripts/offer-check.ts, scripts/damage-art/*.ts):
//
//   npx vite-node -c scripts/vite-node.config.mjs <script.ts> -- <arguments>
//
// They can't use the app's vite.config.ts: it refuses to start while .env names
// production, which is right for the app and irrelevant to a calculator.
import { fileURLToPath } from "node:url";

export default {
  envDir: false, // .env isn't read
  resolve: { alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) } },
};
