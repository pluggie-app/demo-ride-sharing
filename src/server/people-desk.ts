import { RideError } from "../core/errors";
import { DOCUMENTS, checkedOf, type Document, type PayoutData, type PersonData, type StaffActor } from "../core/people";
import { creditLimitOf, type ActionData, type DisputeData } from "../core/support";
import type { TripData } from "../core/trip";
import { shares } from "../shared/fares";
import { PAGE_SIZE, type PeopleFilter } from "../shared/staff";
import type { Gateway } from "./gateway";
import { Money } from "./money";
import { Records, rideNow, type Held } from "./records";
import { isSampleId } from "./sample";
import { mustBe, type Support, type Why } from "./support";

export type HeldPerson = Held<PersonData>;
export interface PersonSums {
  rides: number;
  finished: number;
  cancelled: number;
  /** What a rider paid or a driver earned, in cents. */
  fares: number;
  lastAt: number;
}
export interface PersonPage {
  person: HeldPerson;
  sums: PersonSums;
  /** Ride credit not used yet. */
  creditLeft: number;
  rides: Held<TripData>[];
  disputes: Held<DisputeData>[];
  actions: Held<ActionData>[];
  payouts: Held<PayoutData>[];
}

export const isDriver = (p: PersonData): boolean => p.driver_status !== "none";
/** A person's keys on rides: a sample person keeps the old one after the visit made its own copy. */
const keysOf = ({ id, data }: HeldPerson): string[] => (isSampleId(id) ? [`sample:${id}`, data.person_key] : [data.person_key]);

const sumUp = (driver: boolean, rides: Held<TripData>[]): PersonSums => {
  const paid = rides.filter((r) => r.data.payment_status === "paid");
  return {
    rides: rides.length,
    finished: rides.filter((r) => r.data.status === "completed").length,
    cancelled: rides.filter((r) => r.data.status === "cancelled").length,
    fares: paid.reduce((sum, { data: d }) => sum + (driver ? shares(d.fare).driver + d.adjustment : d.fare - d.credit_used - d.refunded), 0),
    lastAt: rides.reduce((at, r) => Math.max(at, r.data.requested_at), 0),
  };
};

/** What staff see and do about riders and drivers. */
export class PeopleDesk {
  constructor(
    private readonly records: Records,
    private readonly support: Support,
    private readonly money: Money,
    private readonly now: () => number = Date.now,
  ) {}

  static over(gateway: Gateway, support: Support, now: () => number = Date.now): PeopleDesk {
    return new PeopleDesk(new Records(gateway), support, new Money(gateway), now);
  }

  private async rides(actor: StaffActor): Promise<Held<TripData>[]> {
    const now = this.now();
    return (await this.records.all(actor, "rides")).filter((r) => r.data.requested_at <= now).map((r) => ({ ...r, data: rideNow(r.data, now) }));
  }

  async search(actor: StaffActor, filter: PeopleFilter): Promise<{ total: number; page: number; pages: number; people: Array<{ person: HeldPerson; sums: PersonSums }> }> {
    mustBe(actor, "person.read");
    const [people, rides] = await Promise.all([this.records.all(actor, "people"), this.rides(actor)]);
    const byKey = new Map<string, Held<TripData>[]>();
    for (const r of rides)
      for (const key of [r.data.rider_key, r.data.driver_key]) if (key !== "") byKey.set(key, [...(byKey.get(key) ?? []), r]);
    const words = filter.q.toLowerCase().split(/\s+/).filter(Boolean);
    const found = people
      .filter(({ data: p }) => {
        if (filter.who === "riders" && isDriver(p)) return false;
        if (filter.who === "drivers" && !isDriver(p)) return false;
        if (filter.who === "applicants" && p.driver_status !== "pending") return false;
        if (filter.who === "suspended" && !p.suspended) return false;
        const text = `${p.name} ${p.car} ${p.plate}`.toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .map((person) => ({ person, sums: sumUp(isDriver(person.data), keysOf(person).flatMap((k) => byKey.get(k) ?? [])) }))
      .sort((a, b) => Number(isSampleId(a.person.id)) - Number(isSampleId(b.person.id)) || b.sums.lastAt - a.sums.lastAt || a.person.data.name.localeCompare(b.person.data.name));
    const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
    const page = Math.min(filter.page, pages);
    return { total: found.length, page, pages, people: found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) };
  }

  async page(actor: StaffActor, id: string): Promise<PersonPage> {
    mustBe(actor, "person.read");
    const [person, rides, disputes, actions, payouts] = await Promise.all([
      this.records.one(actor, "people", id),
      this.rides(actor),
      this.records.all(actor, "disputes"),
      this.records.all(actor, "actions", { field: "target_id", value: id }),
      this.records.all(actor, "payouts"),
    ]);
    const keys = keysOf(person);
    const driver = isDriver(person.data);
    const theirs = rides.filter((r) => keys.includes(driver ? r.data.driver_key : r.data.rider_key));
    const ids = new Set(theirs.map((r) => r.id));
    return {
      person,
      sums: sumUp(driver, theirs),
      creditLeft: person.data.credit - theirs.reduce((sum, r) => sum + r.data.credit_used, 0),
      rides: theirs.slice(0, 25),
      disputes: disputes.filter((d) => ids.has(d.data.ride_id)),
      actions,
      payouts: payouts.filter((p) => keys.includes(p.data.driver_key)),
    };
  }

  /** The ids of the visit's own people by key, so their rides can link to them. */
  async idsOf(actor: StaffActor): Promise<Map<string, string>> {
    return new Map((await this.records.all(actor, "people")).filter((p) => p.row !== null).map((p) => [p.data.person_key, p.id]));
  }

  private async change(actor: StaffActor, held: HeldPerson, change: Partial<PersonData>): Promise<void> {
    const own = await this.records.own(actor, "people", held);
    await this.records.people.patch(own.row, change);
  }
  private about({ id, data }: HeldPerson): Pick<ActionData, "target_kind" | "target_id" | "target_label"> {
    return { target_kind: "person", target_id: id, target_label: data.name };
  }

  /** Stops new rides at once. A ride under way is still finished. */
  async suspend(actor: StaffActor, id: string, why: Why): Promise<void> {
    mustBe(actor, "person.suspend");
    const held = await this.records.one(actor, "people", id);
    if (held.data.suspended) throw new RideError("same_value");
    await this.change(actor, held, { suspended: true, suspend_notice: why.notice, online_until: 0 });
    await this.support.log(actor, { ...this.about(held), ...why, kind: "suspend", before: "Active", after: "Suspended" });
  }

  async restore(actor: StaffActor, id: string, reason: string): Promise<void> {
    mustBe(actor, "person.suspend");
    const held = await this.records.one(actor, "people", id);
    if (!held.data.suspended) throw new RideError("same_value");
    await this.change(actor, held, { suspended: false, suspend_notice: "" });
    await this.support.log(actor, { ...this.about(held), reason, kind: "restore", before: "Suspended", after: "Active" });
  }

  // Applications

  private async applicant(actor: StaffActor, id: string): Promise<HeldPerson> {
    mustBe(actor, "driver.review");
    const held = await this.records.one(actor, "people", id);
    if (held.data.driver_status !== "pending") throw new RideError("conflict");
    return held;
  }

  async checkDocument(actor: StaffActor, id: string, document: Document): Promise<void> {
    const held = await this.applicant(actor, id);
    const checked = checkedOf(held.data);
    if (checked.includes(document)) throw new RideError("same_value");
    await this.change(actor, held, { documents_ok: [...checked, document].join(" ") });
    await this.support.log(actor, { ...this.about(held), kind: "review_document", before: "", after: document });
  }

  async decideDriver(actor: StaffActor, id: string, approve: boolean, why: Why): Promise<void> {
    const held = await this.applicant(actor, id);
    if (approve && checkedOf(held.data).length < DOCUMENTS.length) throw new RideError("documents_missing");
    await this.change(actor, held, { driver_status: approve ? "approved" : "declined" });
    await this.support.log(actor, { ...this.about(held), ...why, kind: approve ? "approve_driver" : "decline_driver", before: "pending", after: approve ? "approved" : "declined" });
  }

  // Credit

  async credit(actor: StaffActor, id: string, amount: number, why: Why): Promise<void> {
    mustBe(actor, "person.credit");
    if (amount > creditLimitOf(actor.role)) throw new RideError("over_limit");
    const [held, past] = await Promise.all([this.records.one(actor, "people", id), this.credits(actor, id)]);
    if (isDriver(held.data)) throw new RideError("conflict");
    if (past.some((a) => a.data.state === "pending")) throw new RideError("money_waiting");
    // Numbered, so two people cannot give credit at the same moment.
    const action = await this.support.log(actor, {
      ...this.about(held),
      ...why,
      action_key: `${actor.scope}:credit:${id}:${past.length + 1}`,
      kind: "credit",
      state: "pending",
      before: String(held.data.credit),
      after: String(held.data.credit + amount),
      amount,
    });
    await this.bookCredit(actor, held, action);
  }

  /** Finishes credit that stopped half way. */
  async resumeCredit(actor: StaffActor, id: string): Promise<void> {
    mustBe(actor, "person.credit");
    const [held, past] = await Promise.all([this.records.one(actor, "people", id), this.credits(actor, id)]);
    const waiting = past.find((a) => a.data.state === "pending");
    if (!waiting) throw new RideError("conflict");
    await this.bookCredit(actor, held, await this.records.own(actor, "actions", waiting));
  }

  private async credits(actor: StaffActor, id: string): Promise<Held<ActionData>[]> {
    return (await this.records.all(actor, "actions", { field: "target_id", value: id })).filter((a) => a.data.kind === "credit");
  }

  private async bookCredit(actor: StaffActor, held: HeldPerson, action: Held<ActionData> & { row: string }): Promise<void> {
    await this.money.bookCredit(actor.scope, `wayfare-credit-${action.row}`, action.data.amount);
    // Added up from the finished actions, so a repeat cannot count twice.
    const before = (await this.credits(actor, held.id)).filter((a) => a.id !== action.id && a.data.state === "done").reduce((sum, a) => sum + a.data.amount, 0);
    const start = this.records.original(actor, "people", held.id)?.credit ?? 0;
    await this.change(actor, held, { credit: start + before + action.data.amount });
    await this.records.change("actions", action, { state: "done" });
  }
}
