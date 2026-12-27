import * as z from "zod";
import { createApi } from "../src/server/api";
import { createGateway } from "../src/server/gateway";
import { Office } from "../src/server/office";
import { PeopleDesk } from "../src/server/people-desk";
import { Rides } from "../src/server/rides";
import { Sessions } from "../src/server/session";
import { Support } from "../src/server/support";

const EnvSchema = z.object({
  PLUGGIE_API_URL: z.url(),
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

let ready: { support: Support; api: (request: Request) => Promise<Response> } | undefined;
function app(env: Env): NonNullable<typeof ready> {
  if (ready) return ready;
  const cfg = EnvSchema.parse(env);
  const gateway = createGateway({ baseUrl: cfg.PLUGGIE_API_URL, token: cfg.PLUGGIE_TOKEN, fetch: (i, o) => fetch(i, o) });
  const rides = new Rides(gateway);
  const support = Support.over(gateway, rides);
  const limits = { read: env.READS, write: env.WRITES };
  ready = {
    support,
    api: createApi({
      rides,
      support,
      desk: PeopleDesk.over(gateway, support),
      office: Office.over(gateway, support),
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
    console.log(JSON.stringify(await app(env).support.sweepDemo()));
  },
};
