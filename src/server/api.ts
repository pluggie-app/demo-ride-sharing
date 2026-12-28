import * as z from "zod";
import { RideError, type ErrorCode } from "../core/errors";
import { isOver, newScope, startOf } from "../core/visit";
import { LIVE, type Actor, type PayoutData, type Person, type StaffActor } from "../core/people";
import { REFUND_LIMIT, StaffRole, permissionsOf } from "../core/support";
import type { Trip } from "../core/trip";
import * as Api from "../shared/api";
import { shares } from "../shared/fares";
import { PluggieError } from "./gateway";
import type { Rides } from "./rides";
import { staffRoutes, caseView } from "./staff-api";
import type { Office } from "./office";
import type { PeopleDesk } from "./people-desk";
import type { Support } from "./support";
import * as Staff from "../shared/staff";
import { type SessionData, type Sessions } from "./session";

export interface ApiDeps {
  rides: Rides;
  support: Support;
  desk: PeopleDesk;
  office: Office;
  sessions: Sessions;
  now?: () => number;
  /** False when this caller has asked too often. */
  allow?: (bucket: "read" | "write", who: string) => Promise<boolean>;
  log?: (line: string) => void;
}

const SAY: Record<ErrorCode, [number, string]> = {
  bad_request: [400, "Something in that form is missing or too long. Check it and try again."],
  no_visit: [401, "Your demo visit has ended. Start a new one to go on."],
  forbidden: [403, "This side of the demo cannot open that."],
  not_found: [404, "We could not find that."],
  conflict: [409, "That has already changed. We have loaded the latest."],
  outside_area: [422, "Wayfare only drives within Monaco. Pick a spot inside the city."],
  too_close: [422, "Those two spots are next to each other. Pick a place further away."],
  card_declined: [402, "The test card was declined. Choose the approved one and try again."],
  not_paid: [409, "This ride has not been paid, so there is no money to move."],
  over_refund: [422, "That is more than is left on this ride."],
  driver_short: [422, "The driver's balance does not cover that. Take less, or let Wayfare carry it."],
  money_waiting: [409, "Other money here has not finished moving. Settle that first."],
  same_value: [422, "That is what it already says."],
  suspended: [403, "This account is suspended, so it cannot take new rides. The reason is on your home screen."],
  documents_missing: [422, "Check all three documents before you approve this driver."],
  over_limit: [403, "That is more than you may give. Ask an operations manager."],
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
    refunded: d.refunded,
    refundNotice: d.refund_notice,
    driverAdjustment: d.adjustment,
    adjustmentNotice: d.adjustment_notice,
    creditUsed: d.credit_used,
    cancelledByStaff: d.cancelled_by !== "",
    cancelNotice: d.cancel_notice,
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
  suspended: d.suspended,
  suspendNotice: d.suspend_notice,
});

export const payoutView = (id: string, p: PayoutData): Api.PayoutView => ({
  id,
  driver: p.driver_name,
  amount: p.amount,
  status: p.status,
  requestedAt: p.requested_at,
  paidAt: p.paid_at,
});

interface Visit {
  actor: Actor;
  /** Set for a staff role, and nothing else opens the staff panel. */
  staff: StaffActor | null;
  demo: Api.DemoRole;
}
export interface Call {
  request: Request;
  url: URL;
  id: string;
  session: SessionData | null;
}
export type Handler = (call: Call) => Promise<Response>;

const DEMO_NAMES: Record<Api.DemoRole, string> = { rider: "Demo rider", driver: "Demo driver", support: "Demo support agent", ops: "Demo operations manager", finance: "Demo finance lead" };

export const json = (body: unknown, init: ResponseInit = {}): Response =>
  Response.json(body, { ...init, headers: { "cache-control": "no-store", ...init.headers } });

export function createApi({ rides, support, desk, office, sessions, now = Date.now, allow, log = () => undefined }: ApiDeps): (request: Request) => Promise<Response> {
  const read = async <S extends z.ZodType>(request: Request, schema: S): Promise<z.infer<S>> => {
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new RideError("bad_request", "not JSON");
    if (Number(request.headers.get("content-length") ?? 0) > 20_000) throw new RideError("bad_request", "too large");
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new RideError("bad_request", parsed.error.issues.map((i) => i.path.join(".")).join(", "));
    return parsed.data;
  };

  const visitOf = (s: SessionData): Visit => {
    const actor = { key: `${s.scope}:${s.as}`, scope: s.scope, name: DEMO_NAMES[s.as] };
    const role = StaffRole.safeParse(s.as);
    return { actor, demo: s.as, staff: role.success ? { ...actor, role: role.data, since: startOf(s.scope) ?? 0 } : null };
  };
  /** Who is asking, from the sealed cookie alone. */
  const visit = (session: SessionData | null): Visit => {
    if (!session || isOver(session.scope, now())) throw new RideError("no_visit");
    return visitOf(session);
  };
  const me = async (v: Visit): Promise<Api.MeView> => {
    const person = v.demo === "driver" ? await rides.person(v.actor) : null;
    const staff = v.staff && { role: v.staff.role, name: v.staff.name, may: permissionsOf(v.staff.role), refundLimit: REFUND_LIMIT };
    return { demo: v.demo, staff, driver: person && person.data.driver_status !== "none" ? driverView(person, now()) : null };
  };
  const as = (call: Call): Actor => visit(call.session).actor;
  const asStaff = (call: Call): StaffActor => {
    const { staff } = visit(call.session);
    if (!staff) throw new RideError("forbidden");
    return staff;
  };
  const party = (call: Call): "rider" | "driver" => {
    const { demo } = visit(call.session);
    if (demo !== "rider" && demo !== "driver") throw new RideError("forbidden");
    return demo;
  };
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
      await rides.sendMessage(c.session && !isOver(c.session.scope, now()) ? c.session.scope : LIVE, form);
      return done();
    },

    // Demo visits
    "POST /demo/leave": async (c) => {
      // Whatever stays behind goes with the next clean-up, so leaving never fails.
      if (c.session) await support.endVisit(c.session.scope).catch((err: unknown) => log(`leaving: ${String(err)}`));
      return json({ ok: true }, { headers: { "set-cookie": sessions.cleared } });
    },
    "POST /demo": async (c) => {
      const { as: role } = await read(c.request, Api.DemoInput);
      const same = c.session && !isOver(c.session.scope, now()) ? c.session : null;
      const session = { scope: same?.scope ?? newScope(now()), as: role };
      const v = visitOf(session);
      if (role === "driver") await rides.prepareDriver(v.actor);
      return json(await me(v), { headers: { "set-cookie": await sessions.cookie(session) } });
    },
    "GET /me": async (c) => {
      if (!c.session) return json({ demo: null, driver: null, staff: null } satisfies Api.MeView);
      return json(await me(visit(c.session)));
    },

    // Riders
    "GET /trip": async (c) => trip(await rides.currentTrip(as(c))),
    "POST /trips": async (c) => {
      const actor = as(c);
      return trip(await rides.request(actor, await read(c.request, Api.TripInput)));
    },
    "GET /trips": async (c) => {
      const [trips, account] = await Promise.all([rides.riderHistory(as(c)), rides.account(as(c))]);
      return json({ trips: trips.map(tripView), account } satisfies z.infer<typeof Api.HistoryAnswer>);
    },
    "GET /trips/:id": async (c) => trip(await rides.riderTrip(as(c), c.id)),
    "POST /trips/:id/cancel": async (c) => trip(await rides.cancel(as(c), c.id)),
    "POST /trips/:id/rating": async (c) => {
      const { stars, comment } = await read(c.request, Api.RatingInput);
      return trip(await rides.rate(as(c), c.id, stars, comment));
    },
    "POST /trips/:id/pay": async (c) => trip(await rides.pay(as(c), c.id, (await read(c.request, Api.CardInput)).card)),

    // Drivers
    "GET /driver": async (c) => {
      const day = await rides.driverDay(as(c));
      return json({
        now: now(),
        driver: driverView(day.person, now()),
        trip: day.trip && tripView(day.trip),
        ended: day.justEnded && tripView(day.justEnded),
      });
    },
    "POST /driver/online": async (c) => json(driverView(await rides.setOnline(as(c), (await read(c.request, Api.OnlineInput)).at), now())),
    "GET /driver/earnings": async (c) => {
      const e = await rides.earnings(as(c));
      return json({ now: now(), owed: e.owed, requested: e.requested, trips: e.trips.map(tripView), payouts: e.payouts.map((p) => payoutView(p.payout_key, p)) });
    },
    "POST /driver/payouts": async (c) => {
      await rides.requestPayout(as(c));
      return done();
    },
    "POST /driver/trips/:id/accept": async (c) => trip(await rides.accept(as(c), c.id)),
    "POST /driver/trips/:id/decline": async (c) => {
      await rides.decline(as(c), c.id);
      return done();
    },
    "POST /driver/trips/:id/arrive": async (c) => trip(await rides.step(as(c), c.id, "arrive")),
    "POST /driver/trips/:id/start": async (c) => trip(await rides.step(as(c), c.id, "start")),
    "POST /driver/trips/:id/complete": async (c) => trip(await rides.step(as(c), c.id, "complete")),
    "POST /driver/trips/:id/position": async (c) => {
      await rides.moveCar(as(c), c.id, (await read(c.request, Api.PositionInput)).at);
      return done();
    },

    // Problems with a ride, from the people who were on it
    "GET /trips/:id/case": async (c) => {
      const found = await support.theirCase(as(c), party(c), c.id);
      return json({ now: now(), case: found && caseView(found, party(c)) } satisfies Staff.CaseAnswer);
    },
    "POST /trips/:id/case": async (c) => {
      await support.report(as(c), party(c), c.id, await read(c.request, Staff.ReportInput));
      return done();
    },
    "POST /trips/:id/case/messages": async (c) => {
      await support.answer(as(c), party(c), c.id, (await read(c.request, Staff.AnswerInput)).notice);
      return done();
    },

    ...staffRoutes({ support, desk, office, read, asStaff, now }),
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
      const open = /^\/api\/(demo|messages)/.test(url.pathname);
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
