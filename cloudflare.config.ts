import { bindings, defineConfig } from "cf/config";

import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "wayfare-rides",
    compatibilityDate: "2026-08-01",
    entrypoint,
    assets: { runWorkerFirst: ["/api/*"] },
    env: {
      ASSETS: bindings.assets(),
      PLUGGIE_API_URL: bindings.text("https://pluggie.app"),
    },
  },
});
