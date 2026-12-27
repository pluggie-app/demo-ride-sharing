import { beforeEach, describe, expect, it } from "vitest";
import type { z } from "zod";
import { PERMISSIONS, REFUND_LIMIT, StaffRole, may, type Permission } from "../src/core/support";
import { createApi } from "../src/server/api";
import { Rides } from "../src/server/rides";
import { isSampleId } from "../src/server/sample";
import { Sessions } from "../src/server/session";
import { Office } from "../src/server/office";
import { PeopleDesk } from "../src/server/people-desk";
import { Support } from "../src/server/support";
import { DemoRole, DriverAnswer, EarningsAnswer, HistoryAnswer, TripAnswer } from "../src/shared/api";
import { shares } from "../src/shared/fares";
import * as Staff from "../src/shared/staff";
import { FakePluggie } from "./fake";

let clock: number;
let pluggie: FakePluggie;
let api: (request: Request) => Promise<Response>;

beforeEach(() => {
  clock = 1_800_000_000_000;
  const now = () => clock;
  // Each call takes a moment, so calls sent together really cross.
  pluggie = new FakePluggie(() => new Promise((r) => setTimeout(r, 3)));
  const rides = new Rides(pluggie, now);
  const support = Support.over(pluggie, rides, now);
  api = createApi({ rides, support, desk: PeopleDesk.over(pluggie, support, now), office: Office.over(pluggie, support, now), sessions: new Sessions("k".repeat(40)), now });
});

const send = (cookie: string, method: string, path: string, body?: unknown): Promise<Response> =>
  api(new Request(`https://wayfare.test/api${path}`, { method, headers: { "content-type": "application/json", cookie }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
const enter = async (as: z.infer<typeof DemoRole>, from = ""): Promise<string> =>
  ((await send(from, "POST", "/demo", { as })).headers.get("set-cookie") ?? "").split(";")[0] ?? "";
async function ask<S extends z.ZodType>(schema: S, cookie: string, path: string): Promise<z.infer<S>> {
  const res = await send(cookie, "GET", path);
  expect(res.status, path).toBe(200);
  return schema.parse(await res.json());
}
async function post(cookie: string, path: string, body: unknown = {}): Promise<unknown> {
  const res = await send(cookie, "POST", path, body);
  const answer: unknown = await res.json();
  expect([res.status, answer], path).toEqual([200, answer]);
  return answer;
}
const code = async (cookie: string, path: string, body: unknown = {}): Promise<string> => {
  const out = (await (await send(cookie, "POST", path, body)).json()) as { error?: { code: string } };
  return out.error?.code ?? "ok";
};

/** A visit whose rider has just finished and paid a ride. */
async function finishedRide(): Promise<{ rider: string; id: string; fare: number }> {
  const rider = await enter("rider");
  const { trip } = TripAnswer.parse(
    await post(rider, "/trips", {
      requestKey: "request-1",
      from: { label: "Casino", lat: 43.73916, lng: 7.42802 },
      to: { label: "Stadium", lat: 43.72757, lng: 7.41546 },
      tier: "go",
      card: "approved",
    }),
  );
  if (!trip) throw new Error("no ride");
  for (let i = 0; i < 4; i++) {
    clock += 5 * 60_000;
    if (i === 0) clock -= 4.5 * 60_000;
    await send(rider, "GET", `/trips/${trip.id}`);
  }
  const done = (await ask(TripAnswer, rider, `/trips/${trip.id}`)).trip;
  expect(done).toMatchObject({ status: "completed", payment: "paid" });
  return { rider, id: trip.id, fare: trip.fare };
}
const why = { reason: "INTERNAL-ONLY reason", notice: "We are sorry about the long way round." };

describe("a dispute from the rider to the refund", () => {
  it("waits for a manager above the limit, then really moves the money", async () => {
    const { rider, id, fare } = await finishedRide();
    await post(rider, `/trips/${id}/case`, { reason: "route", summary: "The driver took the long way round." });
    expect(await code(rider, `/trips/${id}/case`, { reason: "route", summary: "Once more, please." })).toBe("conflict");

    const support = await enter("support", rider);
    const queue = await ask(Staff.DisputesAnswer, support, "/staff/disputes");
    const dispute = queue.disputes.find((d) => d.rideId === id);
    if (!dispute) throw new Error("not in the queue");
    await post(support, `/staff/disputes/${dispute.id}/take`);
    await post(support, `/staff/disputes/${dispute.id}/reply`, { notice: "Which road did they take?", ask: true });
    await post(support, `/staff/disputes/${dispute.id}/notes`, { reason: "INTERNAL-ONLY note" });
    const back = await enter("rider", support);
    expect((await ask(Staff.CaseAnswer, back, `/trips/${id}/case`)).case?.status).toBe("waiting");
    await post(back, `/trips/${id}/case/messages`, { notice: "Along the sea." });

    expect(await post(support, `/staff/disputes/${dispute.id}/settle`, { ...why, toRider: fare, toDriver: 0 })).toEqual({ state: "approval" });
    expect([...pluggie.refunds]).toHaveLength(0);
    expect(await code(support, `/staff/disputes/${dispute.id}/settle`, { ...why, toRider: 100, toDriver: 0 })).toBe("conflict");
    expect(await code(support, `/staff/rides/${id}/refund`, { ...why, toRider: 100, toDriver: 0 })).toBe("money_waiting");

    const page = await ask(Staff.DisputeAnswer, support, `/staff/disputes/${dispute.id}`);
    const waiting = page.actions.find((a) => a.state === "approval");
    if (!waiting) throw new Error("nothing waits");
    expect(await code(support, `/staff/actions/${waiting.id}/decide`, { agree: true, decision: "Fine by me." })).toBe("forbidden");

    const ops = await enter("ops", support);
    await post(ops, `/staff/actions/${waiting.id}/decide`, { agree: true, decision: "The route was twice as long." });
    expect(await code(ops, `/staff/actions/${waiting.id}/decide`, { agree: true, decision: "Again." })).toBe("conflict");
    const answered = await ask(Staff.AuditAnswer, ops, "/staff/audit?from=visit&role=ops");
    expect(answered.actions).toEqual([expect.objectContaining({ decides: true, role: "ops", state: "done", reason: "The route was twice as long." })]);
    expect([...pluggie.refunds.values()].map((r) => r.amount)).toEqual([fare]);
    expect(pluggie.balances.get("wayfare:demo:refunds")).toBe(-fare);
    expect(pluggie.balances.get("wayfare:demo:cash")).toBe(0);

    const trip = (await ask(TripAnswer, back, `/trips/${id}`)).trip;
    expect(trip).toMatchObject({ refunded: fare, refundNotice: why.notice });
    const seen = await send(back, "GET", `/trips/${id}/case`);
    const text = await seen.text();
    expect(Staff.CaseAnswer.parse(JSON.parse(text)).case).toMatchObject({ status: "closed", outcome: "refunded", refund: fare, answer: why.notice });
    expect(text + JSON.stringify(trip)).not.toContain("INTERNAL-ONLY");
    expect(await code(ops, `/staff/rides/${id}/refund`, { ...why, toRider: 1, toDriver: 0 })).toBe("over_refund");
  });

  it("goes back to the agent when the manager declines", async () => {
    const { rider, id, fare } = await finishedRide();
    const support = await enter("support", rider);
    const { id: dispute } = (await post(support, `/staff/rides/${id}/disputes`, { reason: "fare", summary: "Called about the price.", priority: "high" })) as { id: string };
    await post(support, `/staff/disputes/${dispute}/settle`, { ...why, toRider: fare, toDriver: 0 });
    const ops = await enter("ops", support);
    const { actions } = await ask(Staff.DisputeAnswer, ops, `/staff/disputes/${dispute}`);
    await post(ops, `/staff/actions/${actions.find((a) => a.state === "approval")?.id}/decide`, { agree: false, decision: "Half is enough." });
    expect((await ask(Staff.DisputeAnswer, ops, `/staff/disputes/${dispute}`)).dispute.status).toBe("in_review");
    const answered = await ask(Staff.AuditAnswer, ops, "/staff/audit?from=visit&role=ops");
    expect(answered.actions).toEqual([expect.objectContaining({ decides: true, state: "declined", reason: "Half is enough." })]);
    expect(pluggie.refunds.size).toBe(0);
    expect(await post(support, `/staff/disputes/${dispute}/settle`, { ...why, toRider: 300, toDriver: 0 })).toEqual({ state: "done" });
  });
});

describe("money on a ride", () => {
  it("counts small refunds together against the limit", async () => {
    const { rider, id } = await finishedRide();
    const support = await enter("support", rider);
    const refund = (toRider: number) => post(support, `/staff/rides/${id}/refund`, { ...why, toRider, toDriver: 0 });
    expect(await refund(REFUND_LIMIT - 100)).toEqual({ state: "done" });
    expect(await refund(200)).toEqual({ state: "approval" });
  });

  it("two refunds at once give the money back once", async () => {
    const { rider, id } = await finishedRide();
    const ops = await enter("ops", rider);
    const both = await Promise.all([0, 1].map(() => code(ops, `/staff/rides/${id}/refund`, { ...why, toRider: 300, toDriver: 0 })));
    expect(both.sort()).toEqual(["money_waiting", "ok"]);
    expect(pluggie.refunds.size).toBe(1);
  });

  it("a lower fare takes the driver's share of the difference with it, and the rest stays exact", async () => {
    const { rider, id, fare } = await finishedRide();
    const support = await enter("support", rider);
    expect(await code(support, `/staff/rides/${id}/fare`, { ...why, fare: fare + 100 })).toBe("over_refund");
    expect(await code(support, `/staff/rides/${id}/fare`, { ...why, fare })).toBe("same_value");
    await post(support, `/staff/rides/${id}/fare`, { ...why, fare: fare - 200 });
    const { ride } = await ask(Staff.RideAnswer, support, `/staff/rides/${id}`);
    expect(ride).toMatchObject({ refunded: 200, adjustment: -shares(200).driver, left: fare - 200 });
    expect(pluggie.balances.get("wayfare:demo:simulated-driver")).toBe(shares(fare).driver - shares(200).driver);
    expect([...pluggie.balances.values()].reduce((a, b) => a + b, 0)).toBe(0);
  });

  it("finishes a refund that stopped half way, once", async () => {
    const { rider, id } = await finishedRide();
    const ops = await enter("ops", rider);
    const svc = pluggie.svc.bind(pluggie);
    pluggie.svc = (service, method, path, body, schema) => (path === "/postings" ? Promise.reject(new Error("no answer")) : svc(service, method, path, body, schema));
    expect((await send(ops, "POST", `/staff/rides/${id}/refund`, { ...why, toRider: 300, toDriver: 0 })).status).toBeGreaterThanOrEqual(500);
    pluggie.svc = svc;
    const stuck = (await ask(Staff.RideAnswer, ops, `/staff/rides/${id}`)).actions.find((a) => a.state === "pending");
    await post(ops, `/staff/actions/${stuck?.id}/resume`);
    expect((await ask(Staff.RideAnswer, ops, `/staff/rides/${id}`)).ride.refunded).toBe(300);
    expect([...pluggie.refunds.values()]).toHaveLength(1);
  });
});

describe("the sample history", () => {
  it("is searched and filtered by the server", async () => {
    const ops = await enter("ops");
    const all = await ask(Staff.RidesAnswer, ops, "/staff/rides");
    expect(all.total).toBeGreaterThan(700);
    expect(all.rides).toHaveLength(Staff.PAGE_SIZE);
    const first = all.rides[0];
    if (!first) throw new Error("no rides");
    expect((await ask(Staff.RidesAnswer, ops, `/staff/rides?q=${Staff.refOf(first.id)}`)).rides.map((r) => r.id)).toEqual([first.id]);
    for (const state of Staff.RIDE_STATES) await ask(Staff.RidesAnswer, ops, `/staff/rides?state=${state}`);
    expect((await ask(Staff.RidesAnswer, ops, "/staff/rides?state=cancelled&tier=xl")).rides.every((r) => r.status === "cancelled" && r.tier === "xl")).toBe(true);
    expect((await send(ops, "GET", "/staff/rides?state=other")).status).toBe(400);
  });

  it("can be worked on, and only this visit sees the change", async () => {
    const ops = await enter("ops");
    const list = await ask(Staff.RidesAnswer, ops, "/staff/rides?state=completed");
    const ride = list.rides.find((r) => r.payment === "paid" && r.refunded === 0 && r.dispute === null);
    if (!ride) throw new Error("no ride to refund");
    await post(ops, `/staff/rides/${ride.id}/refund`, { ...why, toRider: ride.fare, toDriver: 0 });
    expect((await ask(Staff.RideAnswer, ops, `/staff/rides/${ride.id}`)).ride).toMatchObject({ sample: true, refunded: ride.fare });
    expect((await ask(Staff.RidesAnswer, ops, "/staff/rides")).total).toBe((await ask(Staff.RidesAnswer, await enter("ops"), "/staff/rides")).total);
    expect((await ask(Staff.RideAnswer, await enter("ops"), `/staff/rides/${ride.id}`)).ride.refunded).toBe(0);
  });

  it("lets a manager settle a sample case that waits for approval", async () => {
    const ops = await enter("ops");
    const { disputes } = await ask(Staff.DisputesAnswer, ops, "/staff/disputes");
    expect(new Set(disputes.map((d) => d.status)).size).toBe(7);
    const held = disputes.find((d) => d.status === "approval");
    const { actions } = await ask(Staff.DisputeAnswer, ops, `/staff/disputes/${held?.id}`);
    await post(ops, `/staff/actions/${actions.find((a) => a.state === "approval")?.id}/decide`, { agree: true, decision: "Agreed." });
    const after = await ask(Staff.DisputeAnswer, ops, `/staff/disputes/${held?.id}`);
    expect(after.dispute.status).toMatch(/refunded|adjusted/);
    expect(after.actions.some((a) => a.state === "approval" || a.state === "pending")).toBe(false);
  });

  it("lets support cancel and reassign rides that are under way", async () => {
    const support = await enter("support");
    const { rides } = await ask(Staff.RidesAnswer, support, "/staff/rides?state=active");
    expect(rides.length).toBeGreaterThan(1);
    const early = rides.find((r) => r.status === "to_pickup" || r.status === "waiting" || r.status === "searching");
    if (early) {
      const { drivers } = await ask(Staff.DriversAnswer, support, `/staff/rides/${early.id}/drivers`);
      await post(support, `/staff/rides/${early.id}/reassign`, { ...why, driverId: drivers[0]?.id });
      expect((await ask(Staff.RideAnswer, support, `/staff/rides/${early.id}`)).ride.driver?.name).toBe(drivers[0]?.name);
    }
    const id = rides[0]?.id ?? "";
    await post(support, `/staff/rides/${id}/cancel`, why);
    expect((await ask(Staff.RideAnswer, support, `/staff/rides/${id}`)).ride).toMatchObject({ status: "cancelled", cancelNotice: why.notice });
    expect(await code(support, `/staff/rides/${id}/cancel`, why)).toBe("conflict");
  });
});

it("a rider's live ride can be given another driver and cancelled", async () => {
  const rider = await enter("rider");
  const { trip } = TripAnswer.parse(
    await post(rider, "/trips", { requestKey: "request-2", from: { label: "Casino", lat: 43.73916, lng: 7.42802 }, to: { label: "Stadium", lat: 43.72757, lng: 7.41546 }, tier: "go", card: "approved" }),
  );
  clock += 30_000;
  const support = await enter("support", rider);
  const { drivers } = await ask(Staff.DriversAnswer, support, `/staff/rides/${trip?.id}/drivers`);
  await post(support, `/staff/rides/${trip?.id}/reassign`, { ...why, driverId: drivers[0]?.id });
  expect((await ask(TripAnswer, rider, "/trip")).trip).toMatchObject({ status: "to_pickup", driver: { name: drivers[0]?.name } });
  await post(support, `/staff/rides/${trip?.id}/cancel`, why);
  const seen = await (await send(rider, "GET", `/trips/${trip?.id}`)).text();
  expect(TripAnswer.parse(JSON.parse(seen)).trip).toMatchObject({ status: "cancelled", cancelledByStaff: true, cancelNotice: why.notice });
  expect(seen).not.toContain("INTERNAL-ONLY");
});

const people = async (cookie: string, query: string): Promise<Staff.PersonRow[]> => (await ask(Staff.PeopleAnswer, cookie, `/staff/people?${query}`)).people;
const historyOf = (cookie: string): Promise<z.infer<typeof HistoryAnswer>> => ask(HistoryAnswer, cookie, "/trips");
const RIDE = { from: { label: "Casino", lat: 43.73916, lng: 7.42802 }, to: { label: "Stadium", lat: 43.72757, lng: 7.41546 }, tier: "go", card: "approved" };

describe("people", () => {
  it("ride credit pays for the next ride first, and is only used once", async () => {
    const { rider, id, fare } = await finishedRide();
    const support = await enter("support", rider);
    const own = (await people(support, "who=riders")).find((p) => !p.sample);
    expect((await ask(Staff.RideAnswer, support, `/staff/rides/${id}`)).ride.riderId).toBe(own?.id);
    expect(await code(support, `/staff/people/${own?.id}/credit`, { ...why, amount: 1001 })).toBe("over_limit");
    await post(support, `/staff/people/${own?.id}/credit`, { ...why, amount: 300 });
    await post(support, `/staff/people/${own?.id}/credit`, { ...why, amount: 200 });
    expect((await historyOf(rider)).account).toEqual({ credit: 500, creditNotice: why.notice, suspended: false, suspendNotice: "" });
    expect(pluggie.balances.get("wayfare:demo:credits")).toBe(500);

    const { trip } = TripAnswer.parse(await post(rider, "/trips", { ...RIDE, requestKey: "request-9" }));
    clock += 30_000;
    await send(rider, "GET", `/trips/${trip?.id}`);
    clock += 60 * 60_000;
    for (let i = 0; i < 3; i++) await Promise.all([send(rider, "GET", `/trips/${trip?.id}`), send(rider, "GET", `/trips/${trip?.id}`)]);
    expect((await ask(TripAnswer, rider, `/trips/${trip?.id}`)).trip).toMatchObject({ payment: "paid", creditUsed: 500, fare });
    expect((await historyOf(rider)).account.credit).toBe(0);
    expect(pluggie.balances.get("wayfare:demo:credits")).toBe(0);
    expect(pluggie.balances.get("wayfare:demo:cash")).toBe(-(fare + fare - 500));
    const page = await ask(Staff.PersonAnswer, support, `/staff/people/${own?.id}`);
    expect(page.person).toMatchObject({ credit: 500, creditLeft: 0, rides: 2 });
  });

  it("a suspended rider and a suspended driver get no new rides until they are restored", async () => {
    const { rider } = await finishedRide();
    const driver = await enter("driver", rider);
    const ops = await enter("ops", rider);
    const own = (await people(ops, "")).filter((p) => !p.sample);
    expect(own).toHaveLength(2);
    for (const p of own) await post(ops, `/staff/people/${p.id}/suspend`, why);
    expect(await code(rider, "/trips", { ...RIDE, requestKey: "request-8" })).toBe("suspended");
    expect((await historyOf(rider)).account).toMatchObject({ suspended: true, suspendNotice: why.notice });
    expect(await code(driver, "/driver/online", { at: { lat: 43.73916, lng: 7.42802 } })).toBe("suspended");
    expect((await ask(DriverAnswer, driver, "/driver")).driver).toMatchObject({ suspended: true, suspendNotice: why.notice, online: false });
    for (const p of own) await post(ops, `/staff/people/${p.id}/restore`, { reason: "Settled by phone." });
    expect(await code(driver, "/driver/online", { at: { lat: 43.73916, lng: 7.42802 } })).toBe("ok");
    expect(await code(rider, "/trips", { ...RIDE, requestKey: "request-8" })).toBe("ok");
  });

  it("a driver is approved only after every document was checked", async () => {
    const ops = await enter("ops");
    const id = (await people(ops, "who=applicants"))[0]?.id ?? "";
    expect(await code(ops, `/staff/people/${id}/decision`, { ...why, approve: true })).toBe("documents_missing");
    const { person } = await ask(Staff.PersonAnswer, ops, `/staff/people/${id}`);
    for (const document of ["licence", "insurance", "registration"] as const) if (!person.checked.includes(document)) await post(ops, `/staff/people/${id}/documents`, { document });
    clock += 1000;
    await post(ops, `/staff/people/${id}/decision`, { ...why, approve: true });
    const after = await ask(Staff.PersonAnswer, ops, `/staff/people/${id}`);
    expect(after.person).toMatchObject({ driver: "approved", checked: ["licence", "insurance", "registration"] });
    expect(after.actions[0]).toMatchObject({ kind: "approve_driver", before: "pending", after: "approved", reason: why.reason });
    expect((await people(ops, "who=applicants")).some((p) => p.id === id)).toBe(false);
  });
});

/** A visit whose own driver drove a rider and asked for the money. */
async function drivenRide(): Promise<{ driver: string; share: number }> {
  const rider = await enter("rider");
  const driver = await enter("driver", rider);
  await post(driver, "/driver/online", { at: RIDE.from });
  const { trip } = TripAnswer.parse(await post(rider, "/trips", { ...RIDE, requestKey: "request-7" }));
  for (const step of ["accept", "arrive", "start", "complete"]) {
    await post(driver, `/driver/trips/${trip?.id}/${step}`);
    clock += 60_000;
  }
  await post(driver, "/driver/payouts");
  return { driver, share: shares(trip?.fare ?? 0).driver };
}

describe("the office", () => {
  it("the books add up to zero, and agree with the ledger about the visit's own driver", async () => {
    const { driver, share } = await drivenRide();
    const finance = await enter("finance", driver);
    const before = await ask(Staff.FinanceAnswer, finance, "/staff/finance");
    expect(before.lines.reduce((sum, l) => sum + l.amount, 0)).toBe(0);
    expect(before.checks).toEqual([{ name: expect.any(String) as string, rides: share, ledger: share }]);
    const mine = before.payouts.find((p) => !p.sample);
    expect(mine).toMatchObject({ amount: share, status: "requested" });
    clock += 1000;
    const answers = await Promise.all([1, 2].map(() => code(finance, `/staff/payouts/${mine?.id}/pay`)));
    expect(answers).toContain("ok");
    expect(pluggie.balances.get("wayfare:demo:paid-out")).toBe(share);
    const after = await ask(Staff.FinanceAnswer, finance, "/staff/finance");
    expect(after.lines.reduce((sum, l) => sum + l.amount, 0)).toBe(0);
    expect(after.checks).toMatchObject([{ rides: 0, ledger: 0 }]);
    expect((await ask(EarningsAnswer, driver, "/driver/earnings")).payouts).toMatchObject([{ status: "paid", amount: share }]);
    expect(await code(finance, `/staff/payouts/${mine?.id}/pay`)).toBe("conflict");
    const { actions } = await ask(Staff.AuditAnswer, finance, "/staff/audit?from=visit");
    expect(actions).toMatchObject([{ kind: "pay_out", state: "done", role: "finance", before: "requested", after: "paid", toRider: share }]);
  });

  it("finishes a payout that stopped half way, once", async () => {
    const { driver, share } = await drivenRide();
    const finance = await enter("finance", driver);
    const mine = (await ask(Staff.FinanceAnswer, finance, "/staff/finance")).payouts.find((p) => !p.sample);
    const svc = pluggie.svc.bind(pluggie);
    pluggie.svc = (service, method, path, body, schema) => (path === "/postings" ? Promise.reject(new Error("no answer")) : svc(service, method, path, body, schema));
    expect((await send(finance, "POST", `/staff/payouts/${mine?.id}/pay`, {})).status).toBeGreaterThanOrEqual(500);
    pluggie.svc = svc;
    expect(await code(finance, `/staff/payouts/${mine?.id}/pay`)).toBe("ok");
    expect(pluggie.balances.get("wayfare:demo:paid-out")).toBe(share);
    expect((await ask(Staff.AuditAnswer, finance, "/staff/audit?from=visit")).total).toBe(1);
  });

  it("a sample payout is marked for this visit only and books nothing", async () => {
    const finance = await enter("finance");
    const sample = (await ask(Staff.FinanceAnswer, finance, "/staff/finance")).payouts.find((p) => p.status === "requested");
    await post(finance, `/staff/payouts/${sample?.id}/pay`);
    const after = await ask(Staff.FinanceAnswer, finance, "/staff/finance");
    expect(after.payouts.find((p) => p.id === sample?.id)).toMatchObject({ status: "paid", sample: true });
    expect(after.lines.reduce((sum, l) => sum + l.amount, 0)).toBe(0);
    expect(pluggie.balances.get("wayfare:demo:paid-out")).toBe(0);
    const other = await ask(Staff.FinanceAnswer, await enter("finance"), "/staff/finance");
    expect(other.payouts.find((p) => p.id === sample?.id)?.status).toBe("requested");
  });

  it("the overview counts the same rides as the ride list, and names only work the role can do", async () => {
    const ops = await enter("ops");
    const seen = await ask(Staff.OverviewAnswer, ops, "/staff/overview");
    expect(seen.today.rides).toBe((await ask(Staff.RidesAnswer, ops, "/staff/rides?period=day")).total);
    expect(seen.active.length).toBe((await ask(Staff.RidesAnswer, ops, "/staff/rides?state=active")).total);
    expect(seen.days).toHaveLength(7);
    expect(seen.needs.map((n) => n.kind)).toEqual(["late", "unowned", "approval", "applicant", "message", "unpaid"].filter((k) => seen.needs.some((n) => n.kind === k)));
    const finance = await ask(Staff.OverviewAnswer, await enter("finance"), "/staff/overview");
    expect(finance.needs.map((n) => n.kind)).toContain("payout");
    expect(finance.needs.map((n) => n.kind)).not.toContain("approval");
  });

  it("a contact message is handled once, and only its own visit and staff see it", async () => {
    const rider = await enter("rider");
    await post(rider, "/messages", { name: "Test Rider", email: "rider@example.com", topic: "ride", body: "Where is my umbrella?" });
    const support = await enter("support", rider);
    const mine = (await ask(Staff.MessagesAnswer, support, "/staff/messages")).messages.find((m) => !m.sample);
    expect(mine?.handled).toBeNull();
    await post(support, `/staff/messages/${mine?.id}/close`, { reason: "Called back." });
    expect(await code(support, `/staff/messages/${mine?.id}/close`, { reason: "Again." })).toBe("conflict");
    expect((await ask(Staff.MessagesAnswer, support, "/staff/messages")).messages.find((m) => !m.sample)?.handled).toMatchObject({ note: "Called back." });
    expect((await ask(Staff.MessagesAnswer, await enter("support"), "/staff/messages")).messages.every((m) => m.sample && !m.handled)).toBe(true);
  });
});

describe("permissions", () => {
  const id = "00000000-0000-4000-8000-000000000000";
  const CALLS: Array<[Permission, string, unknown]> = [
    ["ride.note", `/staff/rides/${id}/notes`, { reason: "A note" }],
    ["ride.cancel", `/staff/rides/${id}/cancel`, why],
    ["ride.reassign", `/staff/rides/${id}/reassign`, { ...why, driverId: id }],
    ["ride.correct_fare", `/staff/rides/${id}/fare`, { ...why, fare: 800 }],
    ["ride.refund", `/staff/rides/${id}/refund`, { ...why, toRider: 100, toDriver: 0 }],
    ["dispute.work", `/staff/rides/${id}/disputes`, { reason: "fare", summary: "A problem", priority: "normal" }],
    ["dispute.work", `/staff/disputes/${id}/take`, {}],
    ["dispute.work", `/staff/disputes/${id}/priority`, { priority: "high", reason: "Waited long" }],
    ["dispute.work", `/staff/disputes/${id}/reply`, { notice: "Hello", ask: false }],
    ["dispute.work", `/staff/disputes/${id}/settle`, { ...why, toRider: 100, toDriver: 0 }],
    ["dispute.work", `/staff/disputes/${id}/reject`, why],
    ["refund.approve", `/staff/actions/${id}/decide`, { agree: true, decision: "Agreed" }],
    ["ride.refund", `/staff/actions/${id}/resume`, {}],
    ["person.credit", `/staff/people/${id}/credit`, { ...why, amount: 500 }],
    ["person.credit", `/staff/people/${id}/credit/resume`, {}],
    ["person.suspend", `/staff/people/${id}/suspend`, why],
    ["person.suspend", `/staff/people/${id}/restore`, { reason: "Settled" }],
    ["driver.review", `/staff/people/${id}/documents`, { document: "licence" }],
    ["driver.review", `/staff/people/${id}/decision`, { ...why, approve: true }],
    ["payout.pay", `/staff/payouts/${id}/pay`, {}],
    ["message.work", `/staff/messages/${id}/close`, { reason: "Called back" }],
  ];
  const READS: Array<[Permission, string]> = [
    ["ride.read", "/staff/rides"],
    ["dispute.read", "/staff/disputes"],
    ["person.read", "/staff/people"],
    ["overview.read", "/staff/overview"],
    ["finance.read", "/staff/finance"],
    ["message.work", "/staff/messages"],
    ["audit.read", "/staff/audit"],
  ];
  it.each(DemoRole.options)("%s may do only what the table says", async (as) => {
    const cookie = await enter(as);
    const role = StaffRole.safeParse(as);
    for (const [permission, path, body] of CALLS) {
      // An unknown id answers "not_found" only to somebody who was let through.
      expect(await code(cookie, path, body), `${as} ${path}`).toBe(role.success && may(role.data, permission) ? "not_found" : "forbidden");
    }
    for (const [permission, path] of READS) expect((await send(cookie, "GET", path)).status, `${as} ${path}`).toBe(role.success && may(role.data, permission) ? 200 : 403);
  });

  it("every role is refused something", () => {
    for (const role of StaffRole.options.filter((r) => r !== "ops")) expect((Object.keys(PERMISSIONS) as Permission[]).some((p) => !may(role, p))).toBe(true);
  });

  it("nobody reaches another visit's rides or cases", async () => {
    const { rider, id } = await finishedRide();
    await post(rider, `/trips/${id}/case`, { reason: "fare", summary: "Too expensive." });
    const mine = await enter("support", rider);
    const dispute = (await ask(Staff.DisputesAnswer, mine, "/staff/disputes")).disputes.find((d) => !isSampleId(d.id));
    const stranger = await enter("ops");
    for (const path of [`/staff/rides/${id}`, `/staff/disputes/${dispute?.id}`]) expect((await send(stranger, "GET", path)).status).toBe(404);
    const other = await enter("rider");
    expect((await send(other, "GET", `/trips/${id}/case`)).status).toBe(404);
    expect(await code(other, `/trips/${id}/case`, { reason: "fare", summary: "Not mine." })).toBe("not_found");
  });
});
