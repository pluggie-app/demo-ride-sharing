import { beforeEach, describe, expect, it } from "vitest";
import { LIVE, type Actor } from "../src/core/people";
import { OFFER_MS, SIMULATED_AFTER_MS, advance, legMs } from "../src/core/trip";
import { COLLECTIONS } from "../src/server/collections";
import { Rides, type TripRequest } from "../src/server/rides";
import { TripData } from "../src/core/trip";
import { PersonData } from "../src/core/people";
import { fareFor, shares } from "../src/shared/fares";
import { PLACES } from "../src/shared/places";
import { FakePluggie } from "./fake";

let clock = 0;
let pluggie: FakePluggie;
let rides: Rides;
const actor = (key: string, scope = LIVE): Actor => ({ key, scope, name: key });
const rider = actor("rider");
const place = (id: string) => {
  const p = PLACES.find((x) => x.id === id);
  if (!p) throw new Error(id);
  return { label: p.name, lat: p.lat, lng: p.lng };
};
const order = (requestKey = "request-1", card: TripRequest["card"] = "approved"): TripRequest => ({
  requestKey,
  from: place("casino"),
  to: place("stadium"),
  tier: "go",
  card,
});

async function applicant(who: Actor): Promise<string> {
  const { id } = await rides.person(who);
  Object.assign(pluggie.rows.get("wf_people")?.get(id) ?? {}, { car: "A car", plate: "ABC", driver_status: "pending" });
  return id;
}
async function driverOnline(key: string, scope = LIVE, at = place("station")): Promise<Actor> {
  const who = actor(key, scope);
  await applicant(who);
  for (const row of pluggie.rows.get("wf_people")?.values() ?? []) if (row["person_key"] === key) row["driver_status"] = "approved";
  await rides.setOnline(who, at);
  return who;
}
async function staffMember(key: string): Promise<Actor> {
  const who = actor(key);
  await rides.person(who);
  for (const row of pluggie.rows.get("wf_people")?.values() ?? []) if (row["person_key"] === key) row["is_staff"] = true;
  return who;
}

beforeEach(() => {
  clock = 1_800_000_000_000;
  pluggie = new FakePluggie();
  rides = new Rides(pluggie, () => clock);
});

describe("a simulated driver", () => {
  it("takes the trip when nobody is online and carries it to a paid receipt", async () => {
    let trip = await rides.request(rider, order());
    expect(trip.data.status).toBe("searching");
    clock += SIMULATED_AFTER_MS;
    trip = await rides.riderTrip(rider, trip.id);
    expect(trip.data).toMatchObject({ status: "to_pickup", simulated_driver: true, driver_name: "Simulated driver" });
    clock += legMs(trip.data.approach_s);
    expect((await rides.riderTrip(rider, trip.id)).data.status).toBe("waiting");
    clock += 60 * 60_000;
    trip = await rides.riderTrip(rider, trip.id);
    expect(trip.data).toMatchObject({ status: "completed", payment_status: "paid" });
    expect(pluggie.balances.get("wayfare:live:simulated-driver")).toBe(shares(trip.data.fare).driver);
  });

  it("moves only by the time that passed", () => {
    const base = TripData.parse({
      ...Object.fromEntries(Object.keys(TripData.shape).map((k) => [k, null])),
      request_key: "k", scope: LIVE, status: "to_pickup", tier: "go", rider_key: "r", rider_name: "r", simulated_driver: true,
      from_label: "a", from_lat: 1, from_lng: 1, to_label: "b", to_lat: 1, to_lng: 1,
      distance_m: 1000, duration_s: 120, fare: 800, approach_s: 60, requested_at: 0, accepted_at: 1000, card: "approved", payment_status: "none",
    });
    expect(advance(base, 2000).status).toBe("to_pickup");
    const late = advance(base, 1_000_000);
    expect(late.status).toBe("completed");
    expect(late.ended_at).toBe(1000 + legMs(60) + 5000 + legMs(120));
    expect(advance({ ...base, simulated_driver: false }, 1_000_000).status).toBe("to_pickup");
  });
});

describe("real drivers", () => {
  it("gets the offer, accepts and is paid their share", async () => {
    const driver = await driverOnline("ana");
    const trip = await rides.request(rider, order());
    const day = await rides.driverDay(driver);
    expect(day.trip?.id).toBe(trip.id);
    await rides.accept(driver, trip.id);
    await expect(rides.step(driver, trip.id, "start")).rejects.toMatchObject({ code: "conflict" });
    for (const step of ["arrive", "start", "complete"] as const) await rides.step(driver, trip.id, step);
    const earned = await rides.earnings(driver);
    expect(earned.owed).toBe(shares(trip.data.fare).driver);
    expect(earned.trips).toHaveLength(1);
  });

  it("only one of two answers to one offer wins", async () => {
    const driver = await driverOnline("ana");
    const trip = await rides.request(rider, order());
    const results = await Promise.allSettled([rides.accept(driver, trip.id), rides.cancel(rider, trip.id)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("two screens reading at once hand the trip to one driver", async () => {
    await driverOnline("ana");
    await driverOnline("bo", LIVE, place("casino"));
    const trip = await rides.request(rider, order());
    const seen = await Promise.all([rides.riderTrip(rider, trip.id), rides.riderTrip(rider, trip.id)]);
    expect(new Set(seen.map((t) => t.data.driver_key))).toEqual(new Set(["bo"]));
    await expect(rides.accept(actor("ana"), trip.id)).rejects.toMatchObject({ code: "not_found" });
  });

  it("passes an offer on when it expires or is declined, then sends the simulated driver", async () => {
    await driverOnline("bo", LIVE, place("casino"));
    await driverOnline("ana");
    const trip = await rides.request(rider, order());
    expect(trip.data.driver_key).toBe("bo");
    clock += OFFER_MS + 1;
    expect((await rides.riderTrip(rider, trip.id)).data.driver_key).toBe("ana");
    await expect(rides.accept(actor("bo"), trip.id)).rejects.toMatchObject({ code: "not_found" });
    await rides.decline(actor("ana"), trip.id);
    expect((await rides.riderTrip(rider, trip.id)).data).toMatchObject({ status: "to_pickup", simulated_driver: true });
  });

  it("cannot accept late", async () => {
    const driver = await driverOnline("ana");
    const trip = await rides.request(rider, order());
    clock += OFFER_MS + 1;
    await expect(rides.accept(driver, trip.id)).rejects.toMatchObject({ code: "conflict" });
  });

  it("a car's own position report does not stop the rider cancelling", async () => {
    const driver = await driverOnline("ana");
    const trip = await rides.request(rider, order());
    await rides.accept(driver, trip.id);
    clock += 10_000;
    const [, cancelled] = await Promise.all([rides.moveCar(driver, trip.id, place("casino")), rides.cancel(rider, trip.id)]);
    expect(cancelled.data.status).toBe("cancelled");
  });

  it("is not offered a trip nobody approved them for", async () => {
    const who = actor("eve");
    await applicant(who);
    await expect(rides.setOnline(who, place("casino"))).rejects.toMatchObject({ code: "forbidden" });
    await expect(rides.driverDay(who)).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("riders", () => {
  it("asking twice makes one trip", async () => {
    await Promise.all([rides.request(rider, order()), rides.request(rider, order())]);
    expect(pluggie.rows.get("wf_trips")?.size).toBe(1);
  });

  it("cannot see, cancel or rate somebody else's trip", async () => {
    const trip = await rides.request(rider, order());
    const other = actor("other");
    await expect(rides.riderTrip(other, trip.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(rides.cancel(other, trip.id)).rejects.toMatchObject({ code: "not_found" });
    await expect(rides.rate(other, trip.id, 5, "")).rejects.toMatchObject({ code: "not_found" });
  });

  it("a declined card leaves the fare open until another is used, and charges once", async () => {
    const { id } = await rides.request(rider, order("request-2", "declined"));
    clock += SIMULATED_AFTER_MS;
    await rides.riderTrip(rider, id);
    clock += 60 * 60_000;
    expect((await rides.riderTrip(rider, id)).data.payment_status).toBe("failed");
    expect((await rides.pay(rider, id, "approved")).data.payment_status).toBe("paid");
    await rides.pay(rider, id, "approved");
    expect(pluggie.charged.size).toBe(1);
    expect(pluggie.posted.size).toBe(1);
  });

  it("two reads of a finished trip charge it once", async () => {
    const { id } = await rides.request(rider, order());
    clock += SIMULATED_AFTER_MS;
    await rides.riderTrip(rider, id);
    clock += 60 * 60_000;
    await Promise.all([rides.riderTrip(rider, id), rides.riderTrip(rider, id), rides.riderTrip(rider, id)]);
    expect(pluggie.charged.size).toBe(1);
    expect(pluggie.posted.size).toBe(1);
  });

  it("rejects places outside Monaco and next door", async () => {
    await expect(rides.quote(place("casino"), { lat: 43.66, lng: 7.2 })).rejects.toMatchObject({ code: "outside_area" });
    await expect(rides.quote(place("casino"), place("casino"))).rejects.toMatchObject({ code: "too_close" });
  });
});

describe("demo visits", () => {
  it("never meet live drivers, live trips or each other", async () => {
    const live = await driverOnline("ana");
    const visitor = actor("demo-1:rider", "demo-1");
    const trip = await rides.request(visitor, order());
    expect(trip.data.driver_key).toBe("");
    expect((await rides.driverDay(live)).trip).toBeNull();
    const desk = actor("demo-2:staff", "demo-2");
    await rides.prepareDemo(desk, "staff");
    expect((await rides.desk(desk)).trips).toHaveLength(0);
    expect((await rides.desk(desk)).drivers.map((d) => d.data.name)).toEqual(["Sample applicant"]);
  });

  it("gives a waiting demo driver a marked practice request, and a new one after a decline", async () => {
    const driver = actor("demo-1:driver", "demo-1");
    await rides.prepareDemo(driver, "driver");
    await rides.setOnline(driver, place("casino"));
    const first = (await rides.driverDay(driver)).trip;
    expect(first?.data).toMatchObject({ simulated_rider: true, status: "searching" });
    if (!first) throw new Error("no offer");
    await rides.decline(driver, first.id);
    expect((await rides.driverDay(driver)).trip).toBeNull();
    clock += 12_000;
    const second = (await rides.driverDay(driver)).trip;
    expect(second && second.id !== first.id).toBe(true);
  });

  it("are swept after a day and leave live rows alone", async () => {
    await rides.request(rider, order());
    await rides.request(actor("demo-1:rider", "demo-1"), order());
    clock += 25 * 60 * 60_000;
    expect(await rides.sweepDemo()).toBe(1);
    expect(pluggie.rows.get("wf_trips")?.size).toBe(1);
  });
});

describe("staff", () => {
  it("alone can open the desk and approve", async () => {
    await expect(rides.desk(rider)).rejects.toMatchObject({ code: "forbidden" });
    const boss = await staffMember("boss");
    const eve = await applicant(actor("eve"));
    await expect(rides.decideDriver(actor("eve"), eve, true)).rejects.toMatchObject({ code: "forbidden" });
    await rides.decideDriver(boss, eve, true);
    expect((await rides.setOnline(actor("eve"), place("casino"))).data.online_until).toBeGreaterThan(clock);
  });

  it("pays a payout once and only what the books owe", async () => {
    const boss = await staffMember("boss");
    const driver = await driverOnline("ana");
    const trip = await rides.request(rider, order());
    await rides.accept(driver, trip.id);
    for (const step of ["arrive", "start", "complete"] as const) await rides.step(driver, trip.id, step);
    const asked = await Promise.allSettled([rides.requestPayout(driver), rides.requestPayout(driver)]);
    expect(asked.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const payout = (await rides.desk(boss)).payouts[0];
    if (!payout) throw new Error("no payout");
    await Promise.all([rides.payDriver(boss, payout.id), rides.payDriver(boss, payout.id)]);
    expect(pluggie.balances.get("wayfare:live:paid-out")).toBe(shares(trip.data.fare).driver);
    expect((await rides.earnings(driver)).owed).toBe(0);
  });
});

it("every stored field has a column", () => {
  const columns = (name: string) => COLLECTIONS.find((c) => c.name === name)?.fields.map((f) => f.name).sort();
  expect(columns("wf_trips")).toEqual(Object.keys(TripData.shape).sort());
  expect(columns("wf_people")).toEqual(Object.keys(PersonData.shape).sort());
});

it("fares have a floor and split without losing a cent", () => {
  expect(fareFor("go", 100, 30)).toBe(800);
  expect(fareFor("xl", 4000, 900)).toBeGreaterThan(fareFor("go", 4000, 900));
  const s = shares(1235);
  expect(s.driver + s.platform).toBe(1235);
});
