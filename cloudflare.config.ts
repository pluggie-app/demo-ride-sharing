import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "wayfare-rides",
    domains: ["wayfare.pluggie.app"],
    workersDev: true,
    compatibilityDate: "2026-08-01",
    entrypoint,
    assets: { runWorkerFirst: ["/api/*"], htmlHandling: "drop-trailing-slash", notFoundHandling: "404-page" },
    observability: { logs: { enabled: true, invocationLogs: false } },
    triggers: [triggers.scheduled({ schedule: "*/15 * * * *" })],
    env: {
      ASSETS: bindings.assets(),
      READS: bindings.rateLimit({ namespace: "2801", simple: { limit: 300, period: 60 } }),
      WRITES: bindings.rateLimit({ namespace: "2802", simple: { limit: 30, period: 60 } }),
      PLUGGIE_API_URL: bindings.text("https://pluggie.app"),
    },
  },
});
