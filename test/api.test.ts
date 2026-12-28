import { beforeEach, describe, expect, it } from "vitest";
import { createApi } from "../src/server/api";
import { Rides } from "../src/server/rides";
import { Sessions } from "../src/server/session";
import { Office } from "../src/server/office";
import { PeopleDesk } from "../src/server/people-desk";
import { Support } from "../src/server/support";
import { MeView, TripAnswer } from "../src/shared/api";
import { FakePluggie } from "./fake";

let clock: number;
let api: (request: Request) => Promise<Response>;
const site = "https://wayfare.test";

beforeEach(() => {
  clock = 1_800_000_000_000;
  const now = () => clock;
  const pluggie = new FakePluggie();
  const rides = new Rides(pluggie, now);
  const support = Support.over(pluggie, rides, now);
  api = createApi({ rides, support, desk: PeopleDesk.over(pluggie, support, now), office: Office.over(pluggie, support, now), sessions: new Sessions("k".repeat(40)), now });
});

const send = (method: string, path: string, body?: unknown, cookie = "", headers: Record<string, string> = {}): Promise<Response> =>
  api(
    new Request(`${site}/api${path}`, {
      method,
      headers: { "content-type": "application/json", cookie, ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
const cookieOf = (res: Response): string => (res.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
const trip = {
  requestKey: "request-1",
  from: { label: "Casino", lat: 43.73916, lng: 7.42802 },
  to: { label: "Stadium", lat: 43.72757, lng: 7.41546 },
  tier: "go",
  card: "approved",
};

describe("a demo visit", () => {
  it("is an HttpOnly, sealed cookie that ends on leaving", async () => {
    const res = await send("POST", "/demo", { as: "rider" });
    expect(res.headers.get("set-cookie")).toMatch(/HttpOnly; Secure; SameSite=Lax/);
    const cookie = cookieOf(res);
    expect(MeView.parse(await (await send("GET", "/me", undefined, cookie)).json())).toEqual({ demo: "rider", driver: null, staff: null });
    const forged = `${cookie.slice(0, -4)}AAAA`;
    expect((await send("GET", "/trip", undefined, forged)).status).toBe(401);
    expect((await send("POST", "/demo/leave", {}, cookie)).headers.get("set-cookie")).toMatch(/Max-Age=0/);
  });

  it("sends the holder of an older kind of cookie to a new visit", async () => {
    const old = { scope: `demo-${crypto.randomUUID()}`, as: "rider", until: clock + 60_000 } as const;
    const cookie = cookieOf(new Response(null, { headers: { "set-cookie": await new Sessions("k".repeat(40)).cookie(old) } }));
    expect(MeView.parse(await (await send("GET", "/me", undefined, cookie)).json())).toMatchObject({ demo: null });
    expect((await send("GET", "/trip", undefined, cookie)).status).toBe(401);
    expect((await send("POST", "/demo", { as: "rider" }, cookie)).status).toBe(200);
  });

  it("ends after four hours, however often the visitor changes sides, in words", async () => {
    const first = cookieOf(await send("POST", "/demo", { as: "driver" }));
    clock += 3 * 60 * 60_000;
    const cookie = cookieOf(await send("POST", "/demo", { as: "rider" }, first));
    clock += 60 * 60_000;
    const res = await send("GET", "/trip", undefined, cookie);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: { code: "no_visit", message: "Your demo visit has ended. Start a new one to go on." } });
  });

  it("starts the driver with an approved car", async () => {
    const cookie = cookieOf(await send("POST", "/demo", { as: "driver" }));
    expect(MeView.parse(await (await send("GET", "/me", undefined, cookie)).json())).toMatchObject({ demo: "driver", driver: { status: "approved" } });
  });
});

describe("the door", () => {
  it.each(["GET /trip", "GET /trips", "GET /driver", "GET /driver/earnings", "GET /staff/rides"])("%s needs a visit", async (call) => {
    const [method = "", path = ""] = call.split(" ");
    expect((await send(method, path)).status).toBe(401);
  });

  it("keeps riders out of the driver and staff areas, whatever they send", async () => {
    const rider = cookieOf(await send("POST", "/demo", { as: "rider" }));
    expect((await send("GET", "/driver", undefined, rider)).status).toBe(403);
    expect((await send("GET", "/staff/rides", undefined, rider, { "x-role": "ops" })).status).toBe(403);
  });

  it("refuses other sites and broken bodies", async () => {
    expect((await send("POST", "/demo", { as: "rider" }, "", { origin: "https://evil.test" })).status).toBe(403);
    expect((await send("POST", "/demo", { as: "owner" })).status).toBe(400);
    expect((await send("POST", "/quote", { from: { lat: "x" } })).status).toBe(400);
    expect((await send("GET", "/nothing")).status).toBe(404);
  });
});

it("a demo visit rides, and its own support agent sees it", async () => {
  const rider = cookieOf(await send("POST", "/demo", { as: "rider" }));
  const made = TripAnswer.parse(await (await send("POST", "/trips", trip, rider)).json()).trip;
  expect(made?.status).toBe("searching");
  clock += 60 * 60_000 / 20;
  const later = TripAnswer.parse(await (await send("GET", `/trips/${made?.id}`, undefined, rider)).json()).trip;
  expect(later?.driver?.simulated).toBe(true);
  const staff = cookieOf(await send("POST", "/demo", { as: "support" }, rider));
  const desk = await send("GET", "/staff/rides", undefined, staff);
  expect(desk.status).toBe(200);
  expect(await desk.text()).toContain(made?.id ?? "none");
});
