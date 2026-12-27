import * as z from "zod";
import { RideError, type ErrorCode } from "../core/errors";
import { LIVE, type Actor, type MessageData, type PayoutData, type Person } from "../core/people";
import type { Trip } from "../core/trip";
import * as Api from "../shared/api";
import { shares } from "../shared/fares";
import type { Accounts, Identity, SignedIn } from "./accounts";
import { PluggieError } from "./gateway";
import type { Rides } from "./rides";
import { DEMO_SECONDS, type SessionData, type Sessions } from "./session";
import type { Row } from "./store";

export interface ApiDeps {
  rides: Rides;
  accounts: Accounts;
  sessions: Sessions;
  now?: () => number;
  /** False when this caller has asked too often. */
  allow?: (bucket: "read" | "write", who: string) => Promise<boolean>;
  log?: (line: string) => void;
}

const SAY: Record<ErrorCode, [number, string]> = {
  bad_request: [400, "Something in that form is missing or too long. Check it and try again."],
  not_signed_in: [401, "Please sign in to go on."],
  session_stale: [401, "Your session needs a refresh."],
  wrong_credentials: [401, "That email and password do not match."],
  email_taken: [409, "There is already an account with this email. Sign in instead."],
  weak_password: [422, "That password is too short or too easy to guess. Try a longer one."],
  locked: [429, "Too many tries. Wait a few minutes, then try again."],
  sign_up_closed: [403, "New accounts are closed at the moment. You can still try the demo."],
  unconfirmed: [403, "This address still has to be confirmed, and Wayfare cannot send email yet. You can still try the demo."],
  auth_unavailable: [503, "Accounts are not available right now. You can still try the demo."],
  forbidden: [403, "Your account cannot open this."],
  not_found: [404, "We could not find that."],
  conflict: [409, "That has already changed. We have loaded the latest."],
  outside_area: [422, "Wayfare only drives within Monaco. Pick a spot inside the city."],
  too_close: [422, "Those two spots are next to each other. Pick a place further away."],
  card_declined: [402, "The test card was declined. Choose the approved one and try again."],
  too_many: [429, "That was a lot of requests. Wait a few seconds and try again."],
  unavailable: [503, "Wayfare is not answering right now. Try again in a moment."],
};

const point = (lat: number, lng: number): { lat: number; lng: number } | null => (lat === 0 && lng === 0 ? null : { lat, lng });

export function tripView({ id, data: d }: Trip): Api.TripView {
  const assigned = d.status !== "searching" && d.driver_name !== "";
  return {
    id,
    status: d.status,
    tier: d.tier,
    from: { label: d.from_label, lat: d.from_lat, lng: d.from_lng },
    to: { label: d.to_label, lat: d.to_lat, lng: d.to_lng },
    distanceM: d.distance_m,
    durationS: d.duration_s,
    fare: d.fare,
    driverShare: shares(d.fare).driver,
    rider: { name: d.rider_name, simulated: d.simulated_rider },
    driver: assigned ? { name: d.driver_name, car: d.driver_car, plate: d.driver_plate, simulated: d.simulated_driver } : null,
    offerExpiresAt: d.offer_expires_at,
    approachS: d.approach_s,
    start: point(d.start_lat, d.start_lng),
    car: point(d.car_lat, d.car_lng),
    requestedAt: d.requested_at,
    acceptedAt: d.accepted_at,
    arrivedAt: d.arrived_at,
    startedAt: d.started_at,
    endedAt: d.ended_at,
    payment: d.payment_status,
    paymentId: d.payment_id,
    stars: d.stars,
    comment: d.comment,
  };
}

const driverView = ({ id, data: d }: Person, now: number): Api.DriverView => ({
  id,
  name: d.name,
  status: d.driver_status,
  tier: d.tier,
  car: d.car,
  plate: d.plate,
  online: d.online_until > now,
  at: point(d.lat, d.lng),
  rating: d.stars_count > 0 ? d.stars_total / d.stars_count : null,
  ratings: d.stars_count,
  appliedAt: d.applied_at,
});

const payoutView = (id: string, p: PayoutData): Api.PayoutView => ({
  id,
  driver: p.driver_name,
  amount: p.amount,
  status: p.status,
  requestedAt: p.requested_at,
  paidAt: p.paid_at,
});

const messageView = ({ id, data: m }: Row<MessageData>): z.infer<typeof Api.MessageView> => ({
  id,
  name: m.name,
  email: m.email,
  topic: m.topic,
  body: m.body,
  done: m.done,
  sentAt: m.sent_at,
});

interface Visit {
  actor: Actor;
  email: string;
  demo: Api.DemoRole | null;
}
interface Call {
  request: Request;
  url: URL;
  id: string;
  session: SessionData | null;
}
type Handler = (call: Call) => Promise<Response>;

const DEMO_NAMES: Record<Api.DemoRole, string> = { rider: "Demo rider", driver: "Demo driver", staff: "Demo operator" };

const json = (body: unknown, init: ResponseInit = {}): Response =>
  Response.json(body, { ...init, headers: { "cache-control": "no-store", ...init.headers } });

export function createApi({ rides, accounts, sessions, now = Date.now, allow, log = () => undefined }: ApiDeps): (request: Request) => Promise<Response> {
  const read = async <S extends z.ZodType>(request: Request, schema: S): Promise<z.infer<S>> => {
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new RideError("bad_request", "not JSON");
    if (Number(request.headers.get("content-length") ?? 0) > 20_000) throw new RideError("bad_request", "too large");
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new RideError("bad_request", parsed.error.issues.map((i) => i.path.join(".")).join(", "));
    return parsed.data;
  };

  const demoVisit = (s: Extract<SessionData, { kind: "demo" }>): Visit => ({
    actor: { key: `${s.scope}:${s.as}`, scope: s.scope, name: DEMO_NAMES[s.as] },
    email: "",
    demo: s.as,
  });
  const accountVisit = (who: Identity): Visit => ({ actor: { key: who.id, scope: LIVE, name: who.name }, email: who.email, demo: null });

  /** Who is asking, from the sealed cookie alone. */
  const visit = async (session: SessionData | null): Promise<Visit> => {
    if (!session) throw new RideError("not_signed_in");
    if (session.kind === "demo") {
      if (session.until < now()) throw new RideError("not_signed_in");
      return demoVisit(session);
    }
    const who = session.accessUntil - 15_000 > now() ? await accounts.verify(session.accessToken) : null;
    if (!who) throw new RideError("session_stale");
    return accountVisit(who);
  };
  const me = async (v: Visit): Promise<Api.MeView> => {
    const person = v.demo === "rider" ? null : await rides.person(v.actor);
    return {
      signedIn: true,
      demo: v.demo,
      name: v.actor.name,
      email: v.email,
      staff: person?.data.is_staff ?? false,
      driver: person && person.data.driver_status !== "none" ? driverView(person, now()) : null,
    };
  };
  const signedIn = async ({ identity, tokens }: SignedIn): Promise<Response> =>
    json(await me(accountVisit(identity)), { headers: { "set-cookie": await sessions.cookie({ kind: "account", ...tokens }) } });
  const as = async (call: Call): Promise<Actor> => (await visit(call.session)).actor;
  const trip = (t: Trip | null): Response => json({ now: now(), trip: t && tripView(t) });
  const done = (): Response => json({ ok: true });

  const routes: Record<string, Handler> = {
    // Open to everybody
    "POST /quote": async (c) => {
      const { from, to } = await read(c.request, Api.RouteInput);
      return json(await rides.quote(from, to));
    },
    "GET /places": async (c) => {
      const q = (c.url.searchParams.get("q") ?? "").trim().slice(0, 100);
      return json({ places: q.length < 2 ? [] : await rides.geo.search(q) });
    },
    "GET /places/at": async (c) => {
      const at = z.object({ lat: z.coerce.number(), lng: z.coerce.number() }).safeParse(Object.fromEntries(c.url.searchParams));
      if (!at.success) throw new RideError("bad_request");
      return json({ place: await rides.geo.nameOf(at.data) });
    },
    "POST /messages": async (c) => {
      const form = await read(c.request, Api.MessageInput);
      await rides.sendMessage(c.session?.kind === "demo" ? c.session.scope : LIVE, form);
      return done();
    },

    // Accounts
    "POST /sign-up": async (c) => {
      const form = await read(c.request, Api.SignUpInput);
      return signedIn(await accounts.signUp(form.email, form.password, form.name));
    },
    "POST /sign-in": async (c) => {
      const form = await read(c.request, Api.SignInInput);
      return signedIn(await accounts.signIn(form.email, form.password));
    },
    "POST /refresh": async (c) => {
      if (c.session?.kind !== "account") throw new RideError("not_signed_in");
      // Another tab may have refreshed first; its cookie is already the new one.
      if (c.session.accessUntil - 60_000 > now()) return done();
      const { tokens } = await accounts.refresh(c.session.refreshToken);
      return json({ ok: true }, { headers: { "set-cookie": await sessions.cookie({ kind: "account", ...tokens }) } });
    },
    "POST /sign-out": async (c) => {
      if (c.session?.kind === "account")
        await accounts.signOut(c.session.refreshToken).catch((err: unknown) => log(`sign-out: ${String(err)}`));
      return json({ ok: true }, { headers: { "set-cookie": sessions.cleared } });
    },
    "POST /demo": async (c) => {
      const { as: role } = await read(c.request, Api.DemoInput);
      const same = c.session?.kind === "demo" && c.session.until > now() ? c.session : null;
      const session = {
        kind: "demo" as const,
        scope: same?.scope ?? `demo-${crypto.randomUUID()}`,
        as: role,
        until: now() + DEMO_SECONDS * 1000,
      };
      const v = demoVisit(session);
      await rides.prepareDemo(v.actor, role);
      return json(await me(v), { headers: { "set-cookie": await sessions.cookie(session) } });
    },
    "GET /accounts": async () => json({ open: await accounts.open() }),
    "GET /me": async (c) => {
      if (!c.session) return json({ signedIn: false, demo: null, name: "", email: "", staff: false, driver: null });
      return json(await me(await visit(c.session)));
    },

    // Riders
    "GET /trip": async (c) => trip(await rides.currentTrip(await as(c))),
    "POST /trips": async (c) => {
      const actor = await as(c);
      return trip(await rides.request(actor, await read(c.request, Api.TripInput)));
    },
    "GET /trips": async (c) => json({ trips: (await rides.riderHistory(await as(c))).map(tripView) }),
    "GET /trips/:id": async (c) => trip(await rides.riderTrip(await as(c), c.id)),
    "POST /trips/:id/cancel": async (c) => trip(await rides.cancel(await as(c), c.id)),
    "POST /trips/:id/rating": async (c) => {
      const { stars, comment } = await read(c.request, Api.RatingInput);
      return trip(await rides.rate(await as(c), c.id, stars, comment));
    },
    "POST /trips/:id/pay": async (c) => trip(await rides.pay(await as(c), c.id, (await read(c.request, Api.CardInput)).card)),

    // Drivers
    "POST /driver/apply": async (c) => {
      const form = await read(c.request, Api.DriverInput);
      return json(driverView(await rides.apply(await as(c), form), now()));
    },
    "GET /driver": async (c) => {
      const day = await rides.driverDay(await as(c));
      return json({
        now: now(),
        driver: driverView(day.person, now()),
        trip: day.trip && tripView(day.trip),
        ended: day.justEnded && tripView(day.justEnded),
      });
    },
    "POST /driver/online": async (c) => json(driverView(await rides.setOnline(await as(c), (await read(c.request, Api.OnlineInput)).at), now())),
    "GET /driver/earnings": async (c) => {
      const e = await rides.earnings(await as(c));
      return json({ now: now(), owed: e.owed, requested: e.requested, trips: e.trips.map(tripView), payouts: e.payouts.map((p) => payoutView(p.payout_key, p)) });
    },
    "POST /driver/payouts": async (c) => {
      await rides.requestPayout(await as(c));
      return done();
    },
    "POST /driver/trips/:id/accept": async (c) => trip(await rides.accept(await as(c), c.id)),
    "POST /driver/trips/:id/decline": async (c) => {
      await rides.decline(await as(c), c.id);
      return done();
    },
    "POST /driver/trips/:id/arrive": async (c) => trip(await rides.step(await as(c), c.id, "arrive")),
    "POST /driver/trips/:id/start": async (c) => trip(await rides.step(await as(c), c.id, "start")),
    "POST /driver/trips/:id/complete": async (c) => trip(await rides.step(await as(c), c.id, "complete")),
    "POST /driver/trips/:id/position": async (c) => {
      await rides.moveCar(await as(c), c.id, (await read(c.request, Api.PositionInput)).at);
      return done();
    },

    // Staff
    "GET /desk": async (c) => {
      const d = await rides.desk(await as(c));
      const at = now();
      return json({
        now: at,
        trips: d.trips.map(tripView),
        drivers: d.drivers.map((p) => driverView(p, at)),
        payouts: d.payouts.map((p) => payoutView(p.id, p.data)),
        messages: d.messages.map(messageView),
      });
    },
    "POST /desk/drivers/:id": async (c) => {
      await rides.decideDriver(await as(c), c.id, (await read(c.request, Api.DecisionInput)).approve);
      return done();
    },
    "POST /desk/payouts/:id/pay": async (c) => {
      await rides.payDriver(await as(c), c.id);
      return done();
    },
    "POST /desk/messages/:id/done": async (c) => {
      await rides.closeMessage(await as(c), c.id);
      return done();
    },
  };

  const match = (method: string, path: string): [Handler, string] | null => {
    const exact = routes[`${method} ${path}`];
    if (exact) return [exact, ""];
    const uuid = /\/([0-9a-f]{8}-[0-9a-f-]{27})(?=\/|$)/.exec(path);
    const found = uuid && routes[`${method} ${path.replace(uuid[0], "/:id")}`];
    return found ? [found, uuid[1] ?? ""] : null;
  };

  const refuse = (code: ErrorCode): Response => {
    const [status, message] = SAY[code];
    return json({ error: { code, message } }, { status });
  };

  return async (request) => {
    const url = new URL(request.url);
    try {
      const found = match(request.method, url.pathname.replace(/^\/api/, ""));
      if (!found) return refuse("not_found");
      const origin = request.headers.get("origin");
      if (request.method !== "GET" && origin !== null && origin !== url.origin) return refuse("forbidden");
      const who = request.headers.get("cf-connecting-ip") ?? "local";
      const open = /^\/api\/(sign-|demo|messages)/.test(url.pathname);
      if (allow && !(await allow(open ? "write" : "read", who))) return refuse("too_many");
      return await found[0]({ request, url, id: found[1], session: await sessions.read(request) });
    } catch (err) {
      if (err instanceof RideError) return refuse(err.code);
      log(`${request.method} ${url.pathname}: ${err instanceof Error ? err.message : String(err)}`);
      if (err instanceof PluggieError && err.status === 429) return refuse("too_many");
      return refuse("unavailable");
    }
  };
}
