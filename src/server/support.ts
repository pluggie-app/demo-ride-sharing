import { RideError } from "../core/errors";
import type { Actor, StaffActor } from "../core/people";
import {
  DUE_MS,
  PRIORITY_OF,
  REFUND_LIMIT,
  isClosed,
  may,
  type Action,
  type ActionData,
  type ActionKind,
  type DisputeData,
  type DisputeReason,
  type Party,
  type Permission,
  type Priority,
} from "../core/support";
import { OFFER_MS, isActive, type Trip, type TripData } from "../core/trip";
import { TIERS, shares } from "../shared/fares";
import { PAGE_SIZE, refOf, type RideFilter } from "../shared/staff";
import { isOver } from "../core/visit";
import type { Gateway } from "./gateway";
import { Money } from "./money";
import { Records, eq, rideNow, type Held } from "./records";
import type { Rides } from "./rides";
import { isSampleId } from "./sample";

const MONEY: readonly ActionKind[] = ["refund", "correct_fare", "adjust_driver"];
type HeldRide = Held<TripData>;
type OwnRide = HeldRide & { row: string };
type HeldDispute = Held<DisputeData>;

/** Why, for the audit trail, and what the rider or driver is told. */
export interface Why {
  reason: string;
  notice: string;
}
export interface GiveBack extends Why {
  kind: "refund" | "correct_fare" | "adjust_driver";
  /** Cents back to the rider. */
  toRider: number;
  /** Cents to the driver; below zero takes them away. */
  toDriver: number;
}
export interface RidePage {
  ride: HeldRide;
  actions: Held<ActionData>[];
  disputes: HeldDispute[];
}
export interface DisputePage {
  dispute: HeldDispute;
  ride: HeldRide;
  actions: Held<ActionData>[];
}
export interface Case {
  dispute: { id: string; data: DisputeData };
  messages: Action[];
}
type Draft = Pick<ActionData, "kind" | "target_kind" | "target_id" | "target_label"> & Partial<ActionData>;

export const mustBe = (actor: StaffActor, permission: Permission): void => {
  if (!may(actor.role, permission)) throw new RideError("forbidden");
};

const PERMISSION_OF = { refund: "ride.refund", correct_fare: "ride.correct_fare", adjust_driver: "ride.refund" } as const;
export const rideLabel = (d: TripData): string => `${d.from_label} to ${d.to_label}`;
/** What is still there to give back on a ride. */
export const leftToRefund = (d: TripData): number => (d.payment_status === "paid" ? d.fare - d.credit_used - d.refunded : 0);
const given = (d: TripData): number => d.refunded + Math.max(0, d.adjustment);

/** What staff do about rides and disputes. Every change leaves a line in the audit trail. */
export class Support {
  constructor(
    private readonly records: Records,
    private readonly rides: Rides,
    private readonly money: Money,
    private readonly now: () => number = Date.now,
  ) {}

  static over(gateway: Gateway, rides: Rides, now: () => number = Date.now): Support {
    return new Support(new Records(gateway), rides, new Money(gateway), now);
  }

  /** The regular clean-up of visits that are over. */
  sweepDemo(): Promise<{ removed: number; left: number }> {
    const now = this.now();
    return this.records.removeVisits((scope) => isOver(scope, now));
  }

  /** Everything one visit wrote, once its visitor leaves. */
  async endVisit(scope: string): Promise<void> {
    await this.records.removeVisits((s) => s === scope, scope);
  }

  // Reading

  /** The ride as it stands. A visit's own ride moves on here too, as its rider may not be watching. */
  private async present(ride: HeldRide): Promise<HeldRide> {
    if (ride.row === null || ride.data.sample_id !== "" || !isActive(ride.data.status)) return { ...ride, data: rideNow(ride.data, this.now()) };
    return { ...ride, data: (await this.rides.settle({ id: ride.row, data: ride.data })).data };
  }

  async listRides(actor: StaffActor): Promise<{ rides: HeldRide[]; disputes: HeldDispute[] }> {
    mustBe(actor, "ride.read");
    const [rides, disputes] = await Promise.all([this.records.all(actor, "rides"), this.records.all(actor, "disputes")]);
    const now = this.now();
    return { rides: await Promise.all(rides.filter((r) => r.data.requested_at <= now).map((r) => this.present(r))), disputes };
  }

  async searchRides(actor: StaffActor, filter: RideFilter): Promise<{ total: number; page: number; pages: number; rides: Array<HeldRide & { dispute: HeldDispute | null }> }> {
    const { rides, disputes } = await this.listRides(actor);
    const about = new Map(disputes.map((d) => [d.data.ride_id, d]));
    const words = filter.q.toLowerCase().split(/\s+/).filter(Boolean);
    const from = filter.period === "all" ? 0 : this.now() - (filter.period === "day" ? 1 : 7) * 24 * 60 * 60_000;
    const inState = ({ id, data: d }: HeldRide): boolean => {
      switch (filter.state) {
        case "all":
          return true;
        case "active":
          return isActive(d.status);
        case "refunded":
          return d.refunded > 0;
        case "disputed":
          return about.has(id);
        case "unpaid":
          return d.payment_status === "failed";
        default:
          return d.status === filter.state;
      }
    };
    const found = rides.filter((r) => {
      const { data: d } = r;
      if (d.requested_at < from || (filter.tier !== "any" && d.tier !== filter.tier) || !inState(r)) return false;
      const text = `${refOf(r.id)} ${d.rider_name} ${d.driver_name} ${d.driver_plate} ${d.from_label} ${d.to_label}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
    const page = Math.min(filter.page, pages);
    const shown = found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    return { total: found.length, page, pages, rides: shown.map((r) => ({ ...r, dispute: about.get(r.id) ?? null })) };
  }

  async ridePage(actor: StaffActor, id: string): Promise<RidePage> {
    mustBe(actor, "ride.read");
    const only = { field: "ride_id", value: id } as const;
    const [ride, actions, disputes] = await Promise.all([
      this.records.one(actor, "rides", id),
      this.records.all(actor, "actions", only),
      this.records.all(actor, "disputes", only),
    ]);
    return { ride: await this.present(ride), actions, disputes };
  }

  async listDisputes(actor: StaffActor): Promise<{ disputes: HeldDispute[]; approvals: Array<Held<ActionData>>; rides: Map<string, TripData> }> {
    mustBe(actor, "dispute.read");
    const [disputes, rides, actions] = await Promise.all([
      this.records.all(actor, "disputes"),
      this.records.all(actor, "rides"),
      this.records.all(actor, "actions"),
    ]);
    return { disputes, approvals: actions.filter((a) => a.data.state === "approval"), rides: new Map(rides.map((r) => [r.id, r.data])) };
  }

  async disputePage(actor: StaffActor, id: string): Promise<DisputePage> {
    mustBe(actor, "dispute.read");
    const dispute = await this.records.one(actor, "disputes", id);
    const [ride, actions] = await Promise.all([
      this.records.one(actor, "rides", dispute.data.ride_id),
      this.records.all(actor, "actions", { field: "ride_id", value: dispute.data.ride_id }),
    ]);
    return { dispute, ride: await this.present(ride), actions };
  }

  // Rides

  async note(actor: StaffActor, rideId: string, kind: "note" | "evidence", reason: string, disputeId = ""): Promise<void> {
    mustBe(actor, "ride.note");
    const ride = await this.records.one(actor, "rides", rideId);
    await this.log(actor, { kind, target_kind: disputeId ? "dispute" : "ride", target_id: disputeId || rideId, target_label: rideLabel(ride.data), ride_id: rideId, dispute_id: disputeId, reason });
  }

  async cancelRide(actor: StaffActor, id: string, why: Why): Promise<void> {
    mustBe(actor, "ride.cancel");
    const held = await this.records.one(actor, "rides", id);
    const now = this.now();
    const live = rideNow(held.data, now);
    if (!isActive(live.status)) throw new RideError("conflict");
    const ride = await this.records.own(actor, "rides", held);
    await this.changeRide(ride, {
      status: "cancelled",
      ended_at: now,
      accepted_at: live.accepted_at,
      arrived_at: live.arrived_at,
      started_at: live.started_at,
      payment_status: "none",
      stars: 0,
      comment: "",
      cancelled_by: actor.name,
      cancel_notice: why.notice,
    });
    await this.log(actor, { ...why, ...this.aboutRide(id, held.data), kind: "cancel", before: live.status, after: "cancelled" });
  }

  /** Drivers who could take a ride over: the visit's own online drivers first, then sample ones. */
  async driversFor(actor: StaffActor, id: string): Promise<Array<{ id: string; name: string; car: string; tier: string; sample: boolean }>> {
    mustBe(actor, "ride.reassign");
    const [ride, people] = await Promise.all([this.records.one(actor, "rides", id), this.records.all(actor, "people")]);
    const now = this.now();
    return people
      .filter(({ data: p }) => p.driver_status === "approved" && !p.suspended && p.online_until > now)
      .filter(({ data: p }) => TIERS.indexOf(p.tier) >= TIERS.indexOf(ride.data.tier) && p.person_key !== ride.data.driver_key && p.name !== ride.data.driver_name)
      // A sample ride stays with sample drivers; nobody could really drive it.
      .filter(({ data: p }) => p.sample_id !== "" || ride.data.sample_id === "")
      .sort((a, b) => Number(a.data.sample_id !== "") - Number(b.data.sample_id !== ""))
      .map(({ id: key, data: p }) => ({ id: key, name: p.name, car: p.car, tier: p.tier, sample: p.sample_id !== "" }));
  }

  async reassign(actor: StaffActor, id: string, driverId: string, why: Why): Promise<void> {
    mustBe(actor, "ride.reassign");
    const [held, options] = await Promise.all([this.records.one(actor, "rides", id), this.driversFor(actor, id)]);
    const now = this.now();
    const live = rideNow(held.data, now);
    if (!["searching", "to_pickup", "waiting"].includes(live.status) || !options.some((o) => o.id === driverId)) throw new RideError("conflict");
    const { data: driver } = await this.records.one(actor, "people", driverId);
    const who = { driver_name: driver.name, driver_car: driver.car, driver_plate: driver.plate, driver_key: driver.person_key };
    const ride = await this.records.own(actor, "rides", held);
    if (held.data.sample_id !== "") await this.changeRide(ride, who);
    else if (driver.sample_id === "")
      await this.changeRide(ride, { ...who, status: "searching", simulated_driver: false, offer_expires_at: now + OFFER_MS, accepted_at: 0, arrived_at: 0, start_lat: 0, start_lng: 0, car_lat: 0, car_lng: 0 });
    else {
      const approach = await this.rides.geo.route(driver, { lat: held.data.from_lat, lng: held.data.from_lng });
      await this.changeRide(ride, {
        ...who,
        // Sample drivers drive as the simulated one does, and hold no account of their own.
        driver_key: "",
        simulated_driver: true,
        status: "to_pickup",
        offer_expires_at: 0,
        accepted_at: now,
        arrived_at: 0,
        approach_s: approach.durationS,
        start_lat: driver.lat,
        start_lng: driver.lng,
        car_lat: 0,
        car_lng: 0,
        car_at: 0,
      });
    }
    await this.log(actor, { ...why, ...this.aboutRide(id, held.data), kind: "reassign", before: live.driver_name || "No driver", after: driver.name });
  }

  /** Lowers what a finished ride cost. The driver's share of the difference goes with it. */
  async correctFare(actor: StaffActor, id: string, fare: number, why: Why): Promise<Held<ActionData>> {
    mustBe(actor, "ride.correct_fare");
    const { data } = await this.records.one(actor, "rides", id);
    const less = data.fare - data.refunded - fare;
    if (less === 0) throw new RideError("same_value");
    if (less < 0) throw new RideError("over_refund");
    return this.giveBack(actor, id, { ...why, kind: "correct_fare", toRider: less, toDriver: -shares(less).driver });
  }

  // Money

  /** The one way money goes back. Above the limit it is written down and waits for a manager. */
  async giveBack(actor: StaffActor, rideId: string, ask: GiveBack, disputeId = ""): Promise<Held<ActionData>> {
    mustBe(actor, PERMISSION_OF[ask.kind]);
    if (ask.toRider < 0 || (ask.toRider === 0 && ask.toDriver === 0)) throw new RideError("bad_request");
    const [held, past] = await Promise.all([
      this.records.one(actor, "rides", rideId),
      this.records.all(actor, "actions", { field: "ride_id", value: rideId }),
    ]);
    const ride = await this.paid(actor, held);
    const { data } = ride;
    if (ask.toRider > leftToRefund(data)) throw new RideError("over_refund");
    const share = shares(data.fare).driver + data.adjustment;
    if (ask.toDriver < 0 && (-ask.toDriver > share || -ask.toDriver > (await this.free(data)))) throw new RideError("driver_short");
    const moves = past.filter((a) => MONEY.includes(a.data.kind));
    if (moves.some((a) => a.data.state === "pending" || a.data.state === "approval")) throw new RideError("money_waiting");
    const waits = !may(actor.role, "refund.approve") && given(data) + ask.toRider + Math.max(0, ask.toDriver) > REFUND_LIMIT;
    // Numbered, so two people cannot give money back on one ride at the same moment.
    const made = await this.log(actor, {
      ...this.aboutRide(rideId, data),
      action_key: `${actor.scope}:money:${rideId}:${moves.length + 1}`,
      kind: ask.kind,
      state: waits ? "approval" : "pending",
      dispute_id: disputeId,
      before: String(ask.kind === "adjust_driver" ? data.adjustment : ask.kind === "correct_fare" ? data.fare - data.refunded : data.refunded),
      after: String(ask.kind === "adjust_driver" ? data.adjustment + ask.toDriver : ask.kind === "correct_fare" ? data.fare - data.refunded - ask.toRider : data.refunded + ask.toRider),
      amount: ask.toRider,
      driver_amount: ask.toDriver,
      reason: ask.reason,
      notice: ask.notice,
    });
    if (waits) {
      if (disputeId) await this.moveDispute(actor, disputeId, { status: "approval" });
      return made;
    }
    return this.run(actor, made, ride);
  }

  /** Moves the money of a written-down action. Every step carries the action's id, so running it again is safe. */
  private async run(actor: StaffActor, action: Held<ActionData> & { row: string }, ride: OwnRide): Promise<Held<ActionData>> {
    const { amount, driver_amount, notice, reason, dispute_id } = action.data;
    const refunded = amount > 0 ? await this.money.refund(ride.data.payment_id, `wayfare-refund-${action.row}`, amount, reason) : ride.data.refunded;
    await this.money.bookReturn(this.trip(ride), `wayfare-return-${action.row}`, amount, driver_amount);
    const adjustment = await this.adjustmentAfter(actor, action);
    await this.changeRide(ride, {
      refunded,
      ...(amount > 0 ? { refund_notice: notice } : {}),
      ...(driver_amount !== 0 ? { adjustment, adjustment_notice: notice } : {}),
    });
    if (dispute_id)
      await this.moveDispute(actor, dispute_id, { status: amount > 0 ? "refunded" : "adjusted", refund: amount, adjustment: driver_amount, answer: notice, closed_at: this.now() });
    return this.records.change("actions", action, { state: "done" });
  }

  /** The driver's total on this ride, added up from the finished actions so that a repeat cannot count twice. */
  private async adjustmentAfter(actor: StaffActor, action: Held<ActionData>): Promise<number> {
    const all = await this.records.all(actor, "actions", { field: "ride_id", value: action.data.ride_id });
    return all.filter((a) => a.id !== action.id && a.data.state === "done").reduce((sum, a) => sum + a.data.driver_amount, action.data.driver_amount);
  }

  async decide(actor: StaffActor, actionId: string, agree: boolean, decision: string): Promise<void> {
    mustBe(actor, "refund.approve");
    const held = await this.records.one(actor, "actions", actionId);
    if (held.data.state !== "approval") throw new RideError("conflict");
    const ride = agree ? await this.paid(actor, await this.records.one(actor, "rides", held.data.ride_id)) : null;
    const action = await this.records.change("actions", await this.records.own(actor, "actions", held), {
      state: agree ? "pending" : "declined",
      decided_by: actor.name,
      decided_at: this.now(),
      decision,
    });
    if (ride) await this.run(actor, action, ride);
    else if (held.data.dispute_id) await this.moveDispute(actor, held.data.dispute_id, { status: "in_review" });
  }

  /** Finishes money that stopped half way, for example when Pluggie did not answer. */
  async resume(actor: StaffActor, actionId: string): Promise<void> {
    mustBe(actor, "ride.refund");
    const held = await this.records.one(actor, "actions", actionId);
    if (held.data.state !== "pending") throw new RideError("conflict");
    const ride = await this.paid(actor, await this.records.one(actor, "rides", held.data.ride_id));
    await this.run(actor, await this.records.own(actor, "actions", held), ride);
  }

  /** What a driver's account still holds after the payouts already asked for. */
  private async free(d: TripData): Promise<number> {
    if (d.simulated_driver) return this.money.owed(d.scope, "");
    const [owed, asked] = await Promise.all([
      this.money.owed(d.scope, d.driver_key),
      this.records.payouts.find({ where: [eq("driver_key", d.driver_key), eq("status", "requested")] }),
    ]);
    return owed - asked.reduce((sum, p) => sum + p.data.amount, 0);
  }

  /** The ride as the visit's own row with a real test payment behind it. */
  private async paid(actor: StaffActor, held: HeldRide): Promise<OwnRide> {
    const live = rideNow(held.data, this.now());
    if (live.status !== "completed") throw new RideError("not_paid");
    if (held.data.sample_id === "") {
      const own = await this.records.own(actor, "rides", held);
      const settled = await this.rides.settle(this.trip(own));
      if (settled.data.payment_status !== "paid") throw new RideError("not_paid");
      return { ...own, data: settled.data };
    }
    if (live.payment_status !== "paid") throw new RideError("not_paid");
    const ride = await this.records.own(actor, "rides", held);
    if (ride.data.payment_id !== "") return ride;
    const trip = this.trip(ride);
    const [paymentId] = await Promise.all([this.money.charge(trip, 1), this.money.bookFare(trip)]);
    if (paymentId === null) throw new RideError("not_paid");
    const { refunded, adjustment } = ride.data;
    if (refunded > 0) await this.money.refund(paymentId, `wayfare-refund-${ride.row}-before`, refunded, "Part of the sample history");
    if (refunded > 0 || adjustment !== 0) await this.money.bookReturn(trip, `wayfare-return-${ride.row}-before`, refunded, adjustment);
    return this.records.change("rides", ride, { payment_id: paymentId });
  }

  private trip(ride: OwnRide): Trip {
    return { id: ride.row, data: ride.data };
  }

  private async changeRide(ride: OwnRide, change: Partial<TripData>): Promise<OwnRide> {
    // The rider's and driver's own screens write this row too, so a lost race is tried again there.
    const { data } = await this.rides.mustWrite(this.trip(ride), change);
    return { ...ride, data };
  }

  // Disputes

  async openByStaff(actor: StaffActor, rideId: string, ask: { reason: DisputeReason; summary: string; priority: Priority }): Promise<string> {
    mustBe(actor, "dispute.work");
    const ride = await this.records.one(actor, "rides", rideId);
    return this.open(actor, actor.role, rideId, ride.data, "staff", ask);
  }

  private async open(actor: Actor, role: ActionData["actor_role"], rideId: string, ride: TripData, by: Party, ask: { reason: DisputeReason; summary: string; priority?: Priority }): Promise<string> {
    const now = this.now();
    const priority = ask.priority ?? PRIORITY_OF[ask.reason];
    const made = await this.records.disputes.create({
      dispute_key: `${actor.scope}:${rideId}:${by}`,
      scope: actor.scope,
      rev: 1,
      ride_id: rideId,
      opened_by: by,
      opener_name: actor.name,
      reason: ask.reason,
      summary: ask.summary,
      status: by === "staff" ? "in_review" : "open",
      priority,
      owner: by === "staff" ? actor.name : "",
      opened_at: now,
      due_at: now + DUE_MS[priority],
    });
    if (!made) throw new RideError("conflict");
    await this.write(actor, role, { kind: "open_dispute", target_kind: "dispute", target_id: made.id, target_label: rideLabel(ride), ride_id: rideId, dispute_id: made.id, after: made.data.status, ...(by === "staff" ? { reason: ask.summary } : { notice: ask.summary }) });
    return made.id;
  }

  async take(actor: StaffActor, id: string): Promise<void> {
    mustBe(actor, "dispute.work");
    const { data } = await this.records.one(actor, "disputes", id);
    if (isClosed(data.status) || data.owner === actor.name) throw new RideError("conflict");
    await this.moveDispute(actor, id, { owner: actor.name, ...(data.status === "open" ? { status: "in_review" as const } : {}) });
    await this.log(actor, { ...this.aboutDispute(id, data), kind: "take_dispute", before: data.owner || "No owner", after: actor.name });
  }

  async setPriority(actor: StaffActor, id: string, priority: Priority, reason: string): Promise<void> {
    mustBe(actor, "dispute.work");
    const { data } = await this.records.one(actor, "disputes", id);
    if (isClosed(data.status)) throw new RideError("conflict");
    if (data.priority === priority) throw new RideError("same_value");
    await this.moveDispute(actor, id, { priority, due_at: data.opened_at + DUE_MS[priority] });
    await this.log(actor, { ...this.aboutDispute(id, data), kind: "set_priority", before: data.priority, after: priority, reason });
  }

  /** Writes to the person who opened the case; `ask` hands it to them until they answer. */
  async reply(actor: StaffActor, id: string, notice: string, ask: boolean): Promise<void> {
    mustBe(actor, "dispute.work");
    const { data } = await this.records.one(actor, "disputes", id);
    if (isClosed(data.status)) throw new RideError("conflict");
    await this.log(actor, { ...this.aboutDispute(id, data), kind: "message", notice });
    if (data.status === "approval") return;
    const status = ask ? "waiting" : "in_review";
    if (data.status !== status || data.owner === "") await this.moveDispute(actor, id, { status, owner: data.owner || actor.name });
  }

  async settleDispute(actor: StaffActor, id: string, money: Omit<GiveBack, "kind">): Promise<Held<ActionData>> {
    mustBe(actor, "dispute.work");
    const { data } = await this.records.one(actor, "disputes", id);
    if (isClosed(data.status) || data.status === "approval") throw new RideError("conflict");
    if (data.owner === "") await this.moveDispute(actor, id, { owner: actor.name });
    return this.giveBack(actor, data.ride_id, { ...money, kind: money.toRider > 0 ? "refund" : "adjust_driver" }, id);
  }

  async reject(actor: StaffActor, id: string, why: Why): Promise<void> {
    mustBe(actor, "dispute.work");
    const { data } = await this.records.one(actor, "disputes", id);
    if (isClosed(data.status) || data.status === "approval") throw new RideError("conflict");
    await this.moveDispute(actor, id, { status: "rejected", owner: data.owner || actor.name, answer: why.notice, closed_at: this.now() });
    await this.log(actor, { ...this.aboutDispute(id, data), ...why, kind: "reject_dispute", before: data.status, after: "rejected" });
  }

  private async moveDispute(actor: StaffActor, id: string, change: Partial<DisputeData>): Promise<void> {
    const own = await this.records.own(actor, "disputes", await this.records.one(actor, "disputes", id));
    await this.records.change("disputes", own, change);
  }

  // The rider's and the driver's side

  /** The ride, after checking that this person was on it. */
  private async theirRide(actor: Actor, party: "rider" | "driver", rideId: string): Promise<Trip> {
    const ride = isSampleId(rideId) ? null : await this.records.rides.get(rideId);
    if (!ride || (party === "rider" ? ride.data.rider_key : ride.data.driver_key) !== actor.key) throw new RideError("not_found");
    return ride;
  }

  async report(actor: Actor, party: "rider" | "driver", rideId: string, ask: { reason: DisputeReason; summary: string }): Promise<void> {
    const ride = await this.theirRide(actor, party, rideId);
    if (isActive(ride.data.status) || ride.data.status === "unmatched") throw new RideError("conflict");
    await this.open(actor, party, rideId, ride.data, party, ask);
  }

  /** A person's own case with what was said to and by them. Notes between staff are never in it. */
  async theirCase(actor: Actor, party: "rider" | "driver", rideId: string): Promise<Case | null> {
    const dispute = await this.records.disputes.first([eq("dispute_key", `${actor.scope}:${rideId}:${party}`)]);
    if (!dispute) {
      await this.theirRide(actor, party, rideId);
      return null;
    }
    const [, lines] = await Promise.all([
      this.theirRide(actor, party, rideId),
      this.records.actions.find({
        where: [eq("dispute_id", dispute.id), { field: "kind", op: "in", value: ["open_dispute", "message", "evidence"] }],
        orderBy: { field: "at", dir: "asc" },
        limit: 100,
      }),
    ]);
    return { dispute, messages: lines };
  }

  async answer(actor: Actor, party: "rider" | "driver", rideId: string, notice: string): Promise<void> {
    const found = await this.theirCase(actor, party, rideId);
    if (!found || isClosed(found.dispute.data.status)) throw new RideError("conflict");
    const { id, data } = found.dispute;
    await this.write(actor, party, { ...this.aboutDispute(id, data), kind: "message", notice });
    if (data.status === "waiting") await this.records.change("disputes", { id, row: id, data }, { status: "in_review" });
  }

  // The audit trail

  private aboutRide(id: string, d: TripData): Pick<ActionData, "target_kind" | "target_id" | "target_label" | "ride_id"> {
    return { target_kind: "ride", target_id: id, target_label: rideLabel(d), ride_id: id };
  }
  private aboutDispute(id: string, d: DisputeData): Pick<ActionData, "target_kind" | "target_id" | "target_label" | "ride_id" | "dispute_id"> {
    return { target_kind: "dispute", target_id: id, target_label: d.reason, ride_id: d.ride_id, dispute_id: id };
  }

  log(actor: StaffActor, draft: Draft): Promise<Held<ActionData> & { row: string }> {
    return this.write(actor, actor.role, draft);
  }

  private async write(actor: Actor, role: ActionData["actor_role"], draft: Draft): Promise<Held<ActionData> & { row: string }> {
    const made = await this.records.actions.create({
      action_key: `${actor.scope}:${crypto.randomUUID()}`,
      scope: actor.scope,
      rev: 1,
      state: "done",
      actor_role: role,
      actor_name: actor.name,
      at: this.now(),
      ...draft,
    });
    if (!made) throw new RideError("money_waiting");
    return { id: made.id, row: made.id, data: made.data };
  }
}
