import * as z from "zod";
import { pluggieAccounts } from "../src/server/accounts";
import { createApi } from "../src/server/api";
import { createGateway } from "../src/server/gateway";
import { Rides } from "../src/server/rides";
import { Sessions } from "../src/server/session";

const EnvSchema = z.object({
  PLUGGIE_API_URL: z.url(),
  PLUGGIE_ENVIRONMENT_ID: z.uuid(),
  PLUGGIE_TOKEN: z.string().min(1),
  JOB_KEY: z.string().min(8),
});

interface Limiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}
interface Env extends Record<string, unknown> {
  ASSETS: { fetch(request: Request): Promise<Response> };
  READS: Limiter;
  WRITES: Limiter;
}

let ready: { rides: Rides; api: (request: Request) => Promise<Response> } | undefined;
function app(env: Env): NonNullable<typeof ready> {
  if (ready) return ready;
  const cfg = EnvSchema.parse(env);
  const rides = new Rides(createGateway({ baseUrl: cfg.PLUGGIE_API_URL, token: cfg.PLUGGIE_TOKEN, fetch: (i, o) => fetch(i, o) }));
  const limits = { read: env.READS, write: env.WRITES };
  ready = {
    rides,
    api: createApi({
      rides,
      accounts: pluggieAccounts(cfg.PLUGGIE_API_URL, cfg.PLUGGIE_ENVIRONMENT_ID),
      sessions: new Sessions(`${cfg.JOB_KEY}:${cfg.PLUGGIE_TOKEN}`),
      allow: async (bucket, who) => (await limits[bucket].limit({ key: who })).success,
      log: (line) => console.error(line),
    }),
  };
  return ready;
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return new URL(request.url).pathname.startsWith("/api/") ? app(env).api(request) : env.ASSETS.fetch(request);
  },
  async scheduled(_event: unknown, env: Env): Promise<void> {
    await app(env).rides.sweepDemo();
  },
};
