import { RideError } from "../core/errors";
import { LIVE, MessageData, PayoutData, PersonData, type Actor, type Person } from "../core/people";
import {
  ACTIVE,
  DRIVER_STEPS,
  OFFER_MS,
  SEARCH_LIMIT_MS,
  SIMULATED_AFTER_MS,
  TripData,
  advance,
  declinedKeys,
  isActive,
  offerOpen,
  type DriverStep,
  type TestCard,
  type Trip,
} from "../core/trip";
import { TIERS, TIER_INFO, fareFor, shares, type Tier } from "../shared/fares";
import { inServiceArea, metresBetween, type LatLng } from "../shared/geo";
import { PLACES, STANDS } from "../shared/places";
import type { Gateway } from "./gateway";
import { Geo, type Route } from "./geo";
import { Money } from "./money";
import { Collection, type Row, type Where } from "./store";

const eq = (field: string, value: string | number | boolean): Where => ({ field, op: "eq", value });

/** A driver counts as online this long after they were last heard from. */
const ONLINE_MS = 90_000;
const HEARTBEAT_MS = 30_000;
const CAR_WRITE_MS = 5_000;
/** A new practice request comes at most this often while a demo driver waits. */
const PRACTICE_EVERY_MS = 12_000;
const DEMO_LIFE_MS = 24 * 60 * 60_000;

export interface Spot extends LatLng {
  label: string;
}
export interface TripRequest {
  requestKey: string;
  from: Spot;
  to: Spot;
  tier: Tier;
  card: TestCard;
}
export interface Quote extends Route {
  fares: Record<Tier, number>;
}
export interface DriverApplication {
  name: string;
  car: string;
  plate: string;
  tier: Tier;
}
export interface DriverDay {
  person: Person;
  trip: Trip | null;
  justEnded: Trip | null;
}
export interface Earnings {
  trips: Trip[];
  payouts: PayoutData[];
  owed: number;
  requested: number;
}
export interface Desk {
  trips: Trip[];
  drivers: Person[];
  payouts: Row<PayoutData>[];
  messages: Row<MessageData>[];
}

const newPerson = (actor: Actor, now: number): PersonData => ({
  person_key: actor.key,
  scope: actor.scope,
  name: actor.name,
  is_staff: false,
  driver_status: "none",
  tier: "go",
  car: "",
  plate: "",
  applied_at: 0,
  online_until: 0,
  lat: 0,
  lng: 0,
  seen_at: 0,
  stars_total: 0,
  stars_count: 0,
  created_at: now,
});

export class Rides {
  readonly geo: Geo;
  private readonly money: Money;
  private readonly trips: Collection<typeof TripData>;
  private readonly people: Collection<typeof PersonData>;
  private readonly payouts: Collection<typeof PayoutData>;
  private readonly messages: Collection<typeof MessageData>;

  constructor(
    gateway: Gateway,
    private readonly now: () => number = Date.now,
  ) {
    this.geo = new Geo(gateway);
    this.money = new Money(gateway);
    this.trips = new Collection(gateway, "wf_trips", TripData);
    this.people = new Collection(gateway, "wf_people", PersonData);
    this.payouts = new Collection(gateway, "wf_payouts", PayoutData);
    this.messages = new Collection(gateway, "wf_messages", MessageData);
  }

  // People

  async person(actor: Actor): Promise<Person> {
    const where = [eq("person_key", actor.key)];
    const known = await this.people.first(where);
    if (known) return known;
    const made = await this.people.create(newPerson(actor, this.now()));
    const row = made ?? (await this.people.first(where));
    if (!row) throw new RideError("unavailable");
    return row;
  }

  /** The prepared sample account a demo visit starts from. */
  async prepareDemo(actor: Actor, as: "rider" | "driver" | "staff"): Promise<void> {
    if (actor.scope === LIVE) throw new RideError("forbidden");
    if (as === "rider") return;
    const now = this.now();
    const base = newPerson(actor, now);
    if (as === "driver") {
      await this.people.create({ ...base, driver_status: "approved", tier: "comfort", car: "Sample car, blue", plate: "DEMO 01", applied_at: now });
      return;
    }
    await Promise.all([
      this.people.create({ ...base, is_staff: true }),
      this.people.create({
        ...base,
        person_key: `${actor.scope}:applicant`,
        name: "Sample applicant",
        driver_status: "pending",
        tier: "xl",
        car: "Sample van, white",
        plate: "DEMO 02",
        applied_at: now,
      }),
    ]);
  }

  // Quotes

  async quote(from: LatLng, to: LatLng): Promise<Quote> {
    if (inServiceArea(from) && inServiceArea(to) && metresBetween(from, to) < 80) throw new RideError("too_close");
    const route = await this.geo.route(from, to);
    const fares = Object.fromEntries(TIERS.map((t) => [t, fareFor(t, route.distanceM, route.durationS)])) as Record<Tier, number>;
    return { ...route, fares };
  }

  // Riders

  async request(actor: Actor, req: TripRequest): Promise<Trip> {
    const [quote, open] = await Promise.all([this.quote(req.from, req.to), this.openTrip(actor)]);
    if (open) return open;
    const key = `${actor.key}:${req.requestKey}`;
    const made = await this.trips.create(
      this.blankTrip(actor.scope, key, req.from, req.to, quote, req.tier, {
        rider_key: actor.key,
        rider_name: actor.name,
        card: req.card,
      }),
    );
    const trip = made ?? (await this.trips.first([eq("request_key", key)]));
    if (!trip) throw new RideError("unavailable");
    return this.settle(trip);
  }

  private blankTrip(
    scope: string,
    requestKey: string,
    from: Spot,
    to: Spot,
    quote: Quote,
    tier: Tier,
    rider: Pick<TripData, "rider_key" | "rider_name" | "card"> & { simulated_rider?: boolean },
  ): TripData {
    return TripData.parse({
      request_key: requestKey,
      scope,
      rev: 1,
      status: "searching",
      tier,
      from_label: from.label,
      from_lat: from.lat,
      from_lng: from.lng,
      to_label: to.label,
      to_lat: to.lat,
      to_lng: to.lng,
      distance_m: quote.distanceM,
      duration_s: quote.durationS,
      fare: quote.fares[tier],
      requested_at: this.now(),
      payment_status: "none",
      ...rider,
    });
  }

  private async openTrip(actor: Actor): Promise<Trip | null> {
    return this.trips.first([eq("rider_key", actor.key), { field: "status", op: "in", value: ACTIVE }]);
  }

  async currentTrip(actor: Actor): Promise<Trip | null> {
    const trip = await this.openTrip(actor);
    return trip && this.settle(trip);
  }

  async riderTrip(actor: Actor, id: string): Promise<Trip> {
    const trip = await this.trips.get(id);
    if (!trip || trip.data.rider_key !== actor.key) throw new RideError("not_found");
    return this.settle(trip);
  }

  riderHistory(actor: Actor): Promise<Trip[]> {
    return this.trips.find({
      where: [eq("rider_key", actor.key), { field: "status", op: "in", value: ["completed", "cancelled", "unmatched"] }],
      orderBy: { field: "requested_at", dir: "desc" },
      limit: 50,
    });
  }

  async cancel(actor: Actor, id: string): Promise<Trip> {
    const trip = await this.riderTrip(actor, id);
    if (trip.data.status === "cancelled") return trip;
    if (!["searching", "to_pickup", "waiting"].includes(trip.data.status)) throw new RideError("conflict");
    return this.mustWrite(trip, { status: "cancelled", ended_at: this.now() });
  }

  async rate(actor: Actor, id: string, stars: number, comment: string): Promise<Trip> {
    const trip = await this.riderTrip(actor, id);
    if (trip.data.status !== "completed" || trip.data.stars > 0) throw new RideError("conflict");
    const rated = await this.mustWrite(trip, { stars, comment });
    if (!trip.data.simulated_driver) {
      const driver = await this.people.first([eq("person_key", trip.data.driver_key)]);
      if (driver)
        await this.people.patch(driver.id, {
          stars_total: driver.data.stars_total + stars,
          stars_count: driver.data.stars_count + 1,
        });
    }
    return rated;
  }

  /** Tries again after a declined card, with the card chosen now. */
  async pay(actor: Actor, id: string, card: TestCard): Promise<Trip> {
    const trip = await this.riderTrip(actor, id);
    if (trip.data.payment_status === "paid") return trip;
    if (trip.data.payment_status !== "failed") throw new RideError("conflict");
    return this.collect(await this.mustWrite(trip, { card, payment_status: "none" }));
  }

  // Moving a trip on

  private async write(trip: Trip, change: Partial<TripData>): Promise<Trip | null> {
    const next = { ...change, rev: trip.data.rev + 1 };
    const won = await this.trips.patchIf(trip.id, [eq("rev", trip.data.rev)], next);
    return won ? { id: trip.id, data: { ...trip.data, ...next } } : null;
  }

  private async mustWrite(trip: Trip, change: Partial<TripData>): Promise<Trip> {
    for (let tries = 0; tries < 3; tries++) {
      const done = await this.write(trip, change);
      if (done) return done;
      const fresh = await this.reread(trip);
      // A moving car also writes the row; only a real change of state is a conflict.
      if (fresh.data.status !== trip.data.status || fresh.data.driver_key !== trip.data.driver_key) break;
      trip = fresh;
    }
    throw new RideError("conflict");
  }

  private async reread(trip: Trip): Promise<Trip> {
    const fresh = await this.trips.get(trip.id);
    if (!fresh) throw new RideError("not_found");
    return fresh;
  }

  /** Brings a trip up to the present: hands out offers, moves simulated cars, collects the fare. */
  private async settle(trip: Trip): Promise<Trip> {
    if (trip.data.status === "searching") return this.match(trip);
    const next = advance(trip.data, this.now());
    if (next.status !== trip.data.status) {
      const { status, arrived_at, started_at, ended_at } = next;
      const moved = await this.write(trip, { status, arrived_at, started_at, ended_at });
      if (!moved) return this.reread(trip);
      trip = moved;
    }
    return trip.data.status === "completed" && trip.data.payment_status === "none" ? this.collect(trip) : trip;
  }

  private async match(trip: Trip): Promise<Trip> {
    const now = this.now();
    const { data } = trip;
    if (offerOpen(data, now)) return trip;
    if (now - data.requested_at > SEARCH_LIMIT_MS)
      return (await this.write(trip, { status: "unmatched", driver_key: "", ended_at: now })) ?? this.reread(trip);
    const declined = data.driver_key ? [...declinedKeys(data), data.driver_key] : declinedKeys(data);
    // A practice request belongs to the one demo driver it was made for.
    if (data.simulated_rider)
      return (await this.write(trip, { status: "unmatched", driver_key: "", ended_at: now })) ?? this.reread(trip);

    const driver = await this.nearestDriver(data, declined, now);
    if (driver) {
      const offer = {
        driver_key: driver.data.person_key,
        driver_name: driver.data.name,
        driver_car: driver.data.car,
        driver_plate: driver.data.plate,
        offer_expires_at: now + OFFER_MS,
        declined_by: declined.join(" "),
      };
      return (await this.write(trip, offer)) ?? this.reread(trip);
    }
    if (now - data.requested_at >= SIMULATED_AFTER_MS) return this.sendSimulatedDriver(trip, now);
    if (data.driver_key === "") return trip;
    return (await this.write(trip, { driver_key: "", driver_name: "", offer_expires_at: 0, declined_by: declined.join(" ") })) ?? this.reread(trip);
  }

  private async nearestDriver(trip: TripData, declined: string[], now: number): Promise<Person | null> {
    const online = await this.people.find({
      where: [eq("scope", trip.scope), eq("driver_status", "approved"), { field: "online_until", op: "gt", value: now }],
    });
    const able = online.filter(
      (p) =>
        !declined.includes(p.data.person_key) &&
        p.data.person_key !== trip.rider_key &&
        TIERS.indexOf(p.data.tier) >= TIERS.indexOf(trip.tier),
    );
    if (able.length === 0) return null;
    const busy = await this.trips.find({
      where: [
        { field: "driver_key", op: "in", value: able.map((p) => p.data.person_key) },
        { field: "status", op: "in", value: ACTIVE },
      ],
    });
    const taken = new Set(busy.map((t) => t.data.driver_key));
    const pickup = { lat: trip.from_lat, lng: trip.from_lng };
    return (
      able
        .filter((p) => !taken.has(p.data.person_key))
        .sort((a, b) => metresBetween(a.data, pickup) - metresBetween(b.data, pickup))[0] ?? null
    );
  }

  private async sendSimulatedDriver(trip: Trip, now: number): Promise<Trip> {
    const pickup = { lat: trip.data.from_lat, lng: trip.data.from_lng };
    const stand = STANDS.filter((s) => metresBetween(s, pickup) > 250).sort((a, b) => metresBetween(a, pickup) - metresBetween(b, pickup))[0];
    if (!stand) throw new RideError("unavailable");
    const approach = await this.geo.route(stand, pickup);
    const sent = await this.write(trip, {
      status: "to_pickup",
      simulated_driver: true,
      driver_key: "",
      driver_name: "Simulated driver",
      driver_car: `Demo ${TIER_INFO[trip.data.tier].label} car`,
      driver_plate: "SIM 001",
      offer_expires_at: 0,
      accepted_at: now,
      approach_s: approach.durationS,
      start_lat: stand.lat,
      start_lng: stand.lng,
    });
    return sent ?? this.reread(trip);
  }

  private async collect(trip: Trip): Promise<Trip> {
    const attempt = trip.data.payment_tries + 1;
    const paymentId = await this.money.charge(trip, attempt);
    if (paymentId === null)
      return (await this.write(trip, { payment_status: "failed", payment_tries: attempt })) ?? this.reread(trip);
    await this.money.bookFare(trip);
    return (
      (await this.write(trip, { payment_status: "paid", payment_id: paymentId, payment_tries: attempt })) ?? this.reread(trip)
    );
  }

  // Drivers

  async apply(actor: Actor, form: DriverApplication): Promise<Person> {
    const person = await this.person(actor);
    if (person.data.driver_status === "approved" || person.data.driver_status === "pending") throw new RideError("conflict");
    const change = { ...form, driver_status: "pending" as const, applied_at: this.now() };
    await this.people.patch(person.id, change);
    return { id: person.id, data: { ...person.data, ...change } };
  }

  private async driver(actor: Actor): Promise<Person> {
    const person = await this.person(actor);
    if (person.data.driver_status !== "approved") throw new RideError("forbidden");
    return person;
  }

  async setOnline(actor: Actor, at: LatLng | null): Promise<Person> {
    const person = await this.driver(actor);
    if (at && !inServiceArea(at)) throw new RideError("outside_area");
    const now = this.now();
    const change = at ? { online_until: now + ONLINE_MS, seen_at: now, lat: at.lat, lng: at.lng } : { online_until: 0 };
    await this.people.patch(person.id, change);
    return { id: person.id, data: { ...person.data, ...change } };
  }

  /** What a driver's screen shows now. Being asked for it also keeps an online driver online. */
  async driverDay(actor: Actor): Promise<DriverDay> {
    let person = await this.driver(actor);
    const now = this.now();
    const online = person.data.online_until > now;
    if (online && now - person.data.seen_at > HEARTBEAT_MS) {
      const beat = { online_until: now + ONLINE_MS, seen_at: now };
      await this.people.patch(person.id, beat);
      person = { id: person.id, data: { ...person.data, ...beat } };
    }
    const mine = await this.trips.find({
      where: [eq("driver_key", actor.key)],
      orderBy: { field: "requested_at", dir: "desc" },
      limit: 1,
    });
    const settled = mine[0] ? await this.settle(mine[0]) : null;
    const active = settled && settled.data.driver_key === actor.key && isActive(settled.data.status) ? settled : null;
    if (active || !online) return { person, trip: active, justEnded: active ? null : settled };
    const offered = await this.offerWaiting(actor, person, now);
    return { person, trip: offered, justEnded: settled };
  }

  private async offerWaiting(actor: Actor, person: Person, now: number): Promise<Trip | null> {
    const waiting = await this.trips.find({
      where: [eq("scope", actor.scope), eq("status", "searching")],
      orderBy: { field: "requested_at", dir: "asc" },
      limit: 3,
    });
    for (const trip of waiting) {
      const settled = await this.settle(trip);
      if (settled.data.status === "searching" && settled.data.driver_key === actor.key) return settled;
    }
    if (actor.scope === LIVE) return null;
    return this.practiceRequest(actor, person, now);
  }

  /** A clearly marked simulated rider, so a demo driver has somebody to drive. */
  private async practiceRequest(actor: Actor, person: Person, now: number): Promise<Trip | null> {
    const slot = Math.floor(now / PRACTICE_EVERY_MS);
    const near = PLACES.filter((p) => metresBetween(p, person.data) > 200);
    const from = near[slot % near.length];
    const far = PLACES.filter((p) => from && metresBetween(p, from) > 600);
    const to = far[(slot * 7) % far.length];
    if (!from || !to) throw new RideError("unavailable");
    const quote = await this.quote(from, to);
    const trip = this.blankTrip(actor.scope, `practice:${actor.key}:${slot}`, { ...from, label: from.name }, { ...to, label: to.name }, quote, "go", {
      rider_key: `simulated:${actor.scope}`,
      rider_name: "Simulated rider",
      card: "approved",
      simulated_rider: true,
    });
    return this.trips.create({
      ...trip,
      driver_key: actor.key,
      driver_name: person.data.name,
      driver_car: person.data.car,
      driver_plate: person.data.plate,
      offer_expires_at: now + OFFER_MS,
    });
  }

  private async driversTrip(actor: Actor, id: string): Promise<Trip> {
    const trip = await this.trips.get(id);
    if (!trip || trip.data.driver_key !== actor.key) throw new RideError("not_found");
    return trip;
  }

  async accept(actor: Actor, id: string): Promise<Trip> {
    const [person, trip] = await Promise.all([this.driver(actor), this.driversTrip(actor, id)]);
    const now = this.now();
    if (!offerOpen(trip.data, now)) throw new RideError("conflict");
    const at = { lat: person.data.lat, lng: person.data.lng };
    const approach = await this.geo.route(at, { lat: trip.data.from_lat, lng: trip.data.from_lng });
    return this.mustWrite(trip, {
      status: "to_pickup",
      accepted_at: now,
      offer_expires_at: 0,
      approach_s: approach.durationS,
      start_lat: at.lat,
      start_lng: at.lng,
      car_lat: at.lat,
      car_lng: at.lng,
      car_at: now,
    });
  }

  async decline(actor: Actor, id: string): Promise<void> {
    const trip = await this.driversTrip(actor, id);
    if (trip.data.status !== "searching") throw new RideError("conflict");
    // Ending the offer now lets the next read pass the trip on.
    await this.mustWrite(trip, { offer_expires_at: 0 });
    if (trip.data.simulated_rider) await this.settle(await this.reread(trip));
  }

  async step(actor: Actor, id: string, step: DriverStep): Promise<Trip> {
    const trip = await this.driversTrip(actor, id);
    const { from, to, stamp } = DRIVER_STEPS[step];
    if (trip.data.status === to) return trip;
    if (trip.data.status !== from) throw new RideError("conflict");
    const moved = await this.mustWrite(trip, { status: to, [stamp]: this.now() });
    if (to !== "completed") return moved;
    const person = await this.person(actor);
    await this.people.patch(person.id, { lat: trip.data.to_lat, lng: trip.data.to_lng, online_until: this.now() + ONLINE_MS, seen_at: this.now() });
    return this.settle(moved);
  }

  async moveCar(actor: Actor, id: string, at: LatLng): Promise<void> {
    if (!inServiceArea(at)) throw new RideError("outside_area");
    const trip = await this.driversTrip(actor, id);
    if (!isActive(trip.data.status) || this.now() - trip.data.car_at < CAR_WRITE_MS) return;
    // The next position follows in seconds, so losing to another write is fine.
    await this.write(trip, { car_lat: at.lat, car_lng: at.lng, car_at: this.now() });
  }

  async earnings(actor: Actor): Promise<Earnings> {
    await this.driver(actor);
    const [trips, payouts, posted] = await Promise.all([
      this.trips.find({
        where: [eq("driver_key", actor.key), eq("status", "completed")],
        orderBy: { field: "requested_at", dir: "desc" },
        limit: 100,
      }),
      this.payouts.find({ where: [eq("driver_key", actor.key)], orderBy: { field: "requested_at", dir: "desc" } }),
      this.money.owed(actor.scope, actor.key),
    ]);
    const requested = payouts.filter((p) => p.data.status === "requested").reduce((sum, p) => sum + p.data.amount, 0);
    return { trips, payouts: payouts.map((p) => p.data), owed: posted - requested, requested };
  }

  async requestPayout(actor: Actor): Promise<PayoutData> {
    const [person, { owed, payouts }] = await Promise.all([this.driver(actor), this.earnings(actor)]);
    if (owed <= 0 || payouts.some((p) => p.status === "requested")) throw new RideError("conflict");
    // Numbering the payouts keeps two taps from asking twice.
    const made = await this.payouts.create({
      payout_key: `${actor.key}:${payouts.length + 1}`,
      scope: actor.scope,
      driver_key: actor.key,
      driver_name: person.data.name,
      amount: owed,
      status: "requested",
      requested_at: this.now(),
    });
    if (!made) throw new RideError("conflict");
    return made.data;
  }

  // Staff

  private async staff(actor: Actor): Promise<void> {
    if (!(await this.person(actor)).data.is_staff) throw new RideError("forbidden");
  }

  async desk(actor: Actor): Promise<Desk> {
    await this.staff(actor);
    const scope = eq("scope", actor.scope);
    const [trips, drivers, payouts, messages] = await Promise.all([
      this.trips.find({ where: [scope], orderBy: { field: "requested_at", dir: "desc" }, limit: 50 }),
      this.people.find({ where: [scope, { field: "driver_status", op: "in", value: ["pending", "approved", "declined"] }], limit: 100 }),
      this.payouts.find({ where: [scope], orderBy: { field: "requested_at", dir: "desc" } }),
      this.messages.find({ where: [scope], orderBy: { field: "sent_at", dir: "desc" } }),
    ]);
    const now = this.now();
    // Shown where they are now; the next read by their own rider or driver writes it down.
    return { trips: trips.map((t) => ({ id: t.id, data: advance(t.data, now) })), drivers, payouts, messages };
  }

  async decideDriver(actor: Actor, id: string, approve: boolean): Promise<void> {
    await this.staff(actor);
    const row = await this.people.get(id);
    if (!row || row.data.scope !== actor.scope || row.data.driver_status === "none") throw new RideError("not_found");
    await this.people.patch(id, approve ? { driver_status: "approved" } : { driver_status: "declined", online_until: 0 });
  }

  async payDriver(actor: Actor, id: string): Promise<void> {
    await this.staff(actor);
    const row = await this.payouts.get(id);
    if (!row || row.data.scope !== actor.scope) throw new RideError("not_found");
    if (row.data.status === "paid") return;
    await this.money.bookPayout(row.data);
    await this.payouts.patch(id, { status: "paid", paid_at: this.now() });
  }

  async closeMessage(actor: Actor, id: string): Promise<void> {
    await this.staff(actor);
    const row = await this.messages.get(id);
    if (!row || row.data.scope !== actor.scope) throw new RideError("not_found");
    await this.messages.patch(id, { done: true });
  }

  // Everybody

  async sendMessage(scope: string, form: Pick<MessageData, "name" | "email" | "topic" | "body">): Promise<void> {
    await this.messages.create({ ...form, scope, sent_at: this.now() });
  }

  /** Clears demo visits older than a day, a few at a time. */
  async sweepDemo(): Promise<number> {
    const before = this.now() - DEMO_LIFE_MS;
    let removed = 0;
    const sweep = async <T extends typeof TripData | typeof PersonData | typeof PayoutData | typeof MessageData>(c: Collection<T>, stamp: string): Promise<void> => {
      const old = await c.find({ where: [{ field: "scope", op: "ne", value: LIVE }, { field: stamp, op: "lt", value: before }], limit: 10 });
      for (const row of old) await c.remove(row.id);
      removed += old.length;
    };
    await sweep(this.trips, "requested_at");
    await sweep(this.people, "created_at");
    await sweep(this.payouts, "requested_at");
    await sweep(this.messages, "sent_at");
    return removed;
  }
}

export const driverShare = (trip: Trip): number => shares(trip.data.fare).driver;
