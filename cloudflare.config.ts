import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "wayfare-rides",
    compatibilityDate: "2026-08-01",
    entrypoint,
    assets: { runWorkerFirst: ["/api/*"], htmlHandling: "drop-trailing-slash", notFoundHandling: "404-page" },
    triggers: [triggers.scheduled({ schedule: "17 * * * *" })],
    env: {
      ASSETS: bindings.assets(),
      READS: bindings.rateLimit({ namespace: "2801", simple: { limit: 300, period: 60 } }),
      WRITES: bindings.rateLimit({ namespace: "2802", simple: { limit: 30, period: 60 } }),
      PLUGGIE_API_URL: bindings.text("https://pluggie.app"),
      PLUGGIE_ENVIRONMENT_ID: bindings.text("62ef6625-f6e3-4c83-a105-13b0c6b3ec6e"),
    },
  },
});
