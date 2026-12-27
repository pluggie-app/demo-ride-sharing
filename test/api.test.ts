import { beforeEach, describe, expect, it } from "vitest";
import { pluggieAccounts } from "../src/server/accounts";
import { createApi } from "../src/server/api";
import { Rides } from "../src/server/rides";
import { Sessions } from "../src/server/session";
import { MeView, TripAnswer } from "../src/shared/api";
import { FakeAccounts, FakePluggie } from "./fake";

let clock: number;
let api: (request: Request) => Promise<Response>;
const site = "https://wayfare.test";

beforeEach(() => {
  clock = 1_800_000_000_000;
  const now = () => clock;
  api = createApi({ rides: new Rides(new FakePluggie(), now), accounts: new FakeAccounts(now), sessions: new Sessions("k".repeat(40)), now });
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
const person = { email: "lea@example.com", password: "a long enough one", name: "Lea" };
const trip = {
  requestKey: "request-1",
  from: { label: "Casino", lat: 43.73916, lng: 7.42802 },
  to: { label: "Stadium", lat: 43.72757, lng: 7.41546 },
  tier: "go",
  card: "approved",
};

describe("sessions", () => {
  it("are HttpOnly, sealed and end on sign-out", async () => {
    const res = await send("POST", "/sign-up", person);
    expect(res.headers.get("set-cookie")).toMatch(/HttpOnly; Secure; SameSite=Lax/);
    expect(await res.text()).not.toMatch(/token/i);
    const cookie = cookieOf(res);
    expect(MeView.parse(await (await send("GET", "/me", undefined, cookie)).json())).toMatchObject({ name: "Lea", staff: false });
    const forged = `${cookie.slice(0, -4)}AAAA`;
    expect((await send("GET", "/trip", undefined, forged)).status).toBe(401);
    expect((await send("POST", "/sign-out", {}, cookie)).headers.get("set-cookie")).toMatch(/Max-Age=0/);
  });

  it("asks for a refresh when the access token runs out, then goes on", async () => {
    const cookie = cookieOf(await send("POST", "/sign-up", person));
    clock += 11 * 60_000;
    const stale = await send("GET", "/trip", undefined, cookie);
    expect(stale.status).toBe(401);
    expect(await stale.json()).toMatchObject({ error: { code: "session_stale" } });
    const fresh = cookieOf(await send("POST", "/refresh", {}, cookie));
    expect((await send("GET", "/trip", undefined, fresh)).status).toBe(200);
  });

  it("refuses a wrong password in words", async () => {
    await send("POST", "/sign-up", person);
    const res = await send("POST", "/sign-in", { email: person.email, password: "nope" });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: { code: "wrong_credentials", message: "That email and password do not match." } });
  });
});

describe("the door", () => {
  it.each(["GET /trip", "GET /trips", "GET /driver", "GET /driver/earnings", "GET /desk"])("%s needs a session", async (call) => {
    const [method = "", path = ""] = call.split(" ");
    expect((await send(method, path)).status).toBe(401);
  });

  it("keeps riders out of the driver and staff areas, whatever they send", async () => {
    const rider = cookieOf(await send("POST", "/sign-up", person));
    expect((await send("GET", "/driver", undefined, rider)).status).toBe(403);
    expect((await send("GET", "/desk", undefined, rider, { "x-role": "staff" })).status).toBe(403);
    const demo = cookieOf(await send("POST", "/demo", { as: "rider" }));
    expect((await send("GET", "/desk", undefined, demo)).status).toBe(403);
  });

  it("refuses other sites and broken bodies", async () => {
    expect((await send("POST", "/demo", { as: "rider" }, "", { origin: "https://evil.test" })).status).toBe(403);
    expect((await send("POST", "/demo", { as: "owner" })).status).toBe(400);
    expect((await send("POST", "/quote", { from: { lat: "x" } })).status).toBe(400);
    expect((await send("GET", "/nothing")).status).toBe(404);
  });
});

it("a demo visit rides, and its own operator sees it", async () => {
  const rider = cookieOf(await send("POST", "/demo", { as: "rider" }));
  const made = TripAnswer.parse(await (await send("POST", "/trips", trip, rider)).json()).trip;
  expect(made?.status).toBe("searching");
  clock += 60 * 60_000 / 20;
  const later = TripAnswer.parse(await (await send("GET", `/trips/${made?.id}`, undefined, rider)).json()).trip;
  expect(later?.driver?.simulated).toBe(true);
  const staff = cookieOf(await send("POST", "/demo", { as: "staff" }, rider));
  const desk = await send("GET", "/desk", undefined, staff);
  expect(desk.status).toBe(200);
  expect(await desk.text()).toContain(made?.id ?? "none");
});

it("says that accounts are closed while Pluggie Auth is off", async () => {
  const answers = (status: number) => pluggieAccounts("https://pluggie.test", "env", () => Promise.resolve(Response.json({}, { status }))).open();
  expect(await answers(404)).toBe(false);
  expect(await answers(200)).toBe(true);
});

it("puts every way Pluggie Auth can refuse a sign-up into words", async () => {
  const signUp = (status: number, body: unknown) => pluggieAccounts("https://pluggie.test", "env", () => Promise.resolve(Response.json(body, { status }))).signUp("a@example.com", "long enough", "A");
  await expect(signUp(200, { status: "verification_sent", verificationId: "v", email: "a@example.com" })).rejects.toMatchObject({ code: "unconfirmed" });
  await expect(signUp(403, { error: "closed", code: "E_AUTH_SIGN_UP_CLOSED" })).rejects.toMatchObject({ code: "sign_up_closed" });
  await expect(signUp(429, { error: "slow down", code: "E_AUTH_RATE_LIMITED" })).rejects.toMatchObject({ code: "locked" });
});
