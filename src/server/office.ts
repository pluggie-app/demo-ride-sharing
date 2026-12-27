import { RideError } from "../core/errors";
import type { MessageData, PayoutData, StaffActor } from "../core/people";
import { isClosed, may, type ActionData } from "../core/support";
import { isActive, type TripData } from "../core/trip";
import { shares } from "../shared/fares";
import { PAGE_SIZE, type AuditFilter, type DayView, type LedgerLine, type NeedKind } from "../shared/staff";
import type { Gateway } from "./gateway";
import { Money } from "./money";
import { Records, eq, rideNow, type Held } from "./records";
import { sampleFor } from "./sample";
import { mustBe, type Support } from "./support";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const DAYS = 7;
const REFUNDS: readonly ActionData["kind"][] = ["refund", "correct_fare"];

export interface DriverSpot {
  id: string;
  name: string;
  lat: number;
  lng: number;
}
export interface Overview {
  today: DayView;
  before: DayView;
  days: DayView[];
  active: Held<TripData>[];
  idle: DriverSpot[];
  needs: Array<{ kind: NeedKind; count: number }>;
}
export interface Finance {
  lines: LedgerLine[];
  taken: number;
  paidRides: number;
  payouts: Held<PayoutData>[];
  /** The visit's own drivers: what the rides say they are owed, next to what Pluggie Ledger holds for them. */
  checks: Array<{ name: string; rides: number; ledger: number }>;
}
export interface HeldMessage {
  id: string;
  data: MessageData;
  answer: Held<ActionData> | null;
}

const sum = <T>(list: readonly T[], of: (one: T) => number): number => list.reduce((total, one) => total + of(one), 0);
const earned = (d: TripData): number => shares(d.fare).driver + d.adjustment;

function dayOf(rides: Held<TripData>[], actions: Held<ActionData>[], from: number, until: number): DayView {
  const mine = rides.filter((r) => r.data.requested_at >= from && r.data.requested_at < until).map((r) => r.data);
  const paid = mine.filter((d) => d.payment_status === "paid");
  const met = mine.filter((d) => d.arrived_at > 0 && d.accepted_at > 0);
  return {
    from,
    rides: mine.length,
    finished: mine.filter((d) => d.status === "completed").length,
    cancelled: mine.filter((d) => d.status === "cancelled").length,
    unmatched: mine.filter((d) => d.status === "unmatched").length,
    fares: sum(paid, (d) => d.fare),
    commission: sum(paid, (d) => shares(d.fare).platform),
    // By the day the money went back, which is often after the day of the ride.
    refunded: sum(
      actions.filter(({ data: a }) => a.state === "done" && REFUNDS.includes(a.kind) && (a.decided_at || a.at) >= from && (a.decided_at || a.at) < until),
      (a) => a.data.amount,
    ),
    waitS: met.length === 0 ? 0 : Math.round(sum(met, (d) => d.arrived_at - d.requested_at) / met.length / 1000),
  };
}

/** What the company looks like from above: today, the money, contact messages and the audit trail. */
export class Office {
  constructor(
    private readonly records: Records,
    private readonly support: Support,
    private readonly money: Money,
    private readonly now: () => number = Date.now,
  ) {}

  static over(gateway: Gateway, support: Support, now: () => number = Date.now): Office {
    return new Office(new Records(gateway), support, new Money(gateway), now);
  }

  private async rides(actor: StaffActor): Promise<Held<TripData>[]> {
    const now = this.now();
    return (await this.records.all(actor, "rides")).filter((r) => r.data.requested_at <= now).map((r) => ({ ...r, data: rideNow(r.data, now) }));
  }

  async overview(actor: StaffActor): Promise<Overview> {
    mustBe(actor, "overview.read");
    const now = this.now();
    const [rides, people, disputes, actions, payouts, messages] = await Promise.all([
      this.rides(actor),
      this.records.all(actor, "people"),
      this.records.all(actor, "disputes"),
      this.records.all(actor, "actions"),
      this.records.all(actor, "payouts"),
      this.readMessages(actor),
    ]);
    const active = rides.filter((r) => isActive(r.data.status));
    const driving = new Set(active.map((r) => r.data.driver_name));
    const open = disputes.filter((d) => !isClosed(d.data.status));
    const count: Record<NeedKind, number> = {
      late: open.filter((d) => d.data.due_at < now).length,
      unowned: open.filter((d) => d.data.status === "open").length,
      approval: may(actor.role, "refund.approve") ? actions.filter((a) => a.data.state === "approval").length : 0,
      applicant: may(actor.role, "driver.review") ? people.filter((p) => p.data.driver_status === "pending").length : 0,
      payout: may(actor.role, "payout.pay") ? payouts.filter((p) => p.data.status === "requested").length : 0,
      message: may(actor.role, "message.work") ? messages.filter((m) => !m.answer && !m.data.done).length : 0,
      unpaid: rides.filter((r) => r.data.payment_status === "failed" && r.data.requested_at >= now - DAY).length,
    };
    return {
      today: dayOf(rides, actions, now - DAY, now + 1),
      before: dayOf(rides, actions, now - 2 * DAY, now - DAY),
      days: Array.from({ length: DAYS }, (_, n) => dayOf(rides, actions, now - (DAYS - n) * DAY, now - (DAYS - n - 1) * DAY)),
      active,
      idle: people
        .filter(({ data: p }) => p.driver_status === "approved" && !p.suspended && p.online_until > now && !driving.has(p.name))
        .map(({ id, data: p }) => ({ id, name: p.name, lat: p.lat, lng: p.lng })),
      needs: (Object.keys(count) as NeedKind[]).map((kind) => ({ kind, count: count[kind] })).filter((n) => n.count > 0),
    };
  }

  // Money

  /** The books as the rides and payouts add up to them. Like the ledger's own accounts, the lines sum to zero. */
  async finance(actor: StaffActor): Promise<Finance> {
    mustBe(actor, "finance.read");
    const [rides, payouts, people] = await Promise.all([this.rides(actor), this.records.all(actor, "payouts"), this.records.all(actor, "people")]);
    const paid = rides.filter((r) => r.data.payment_status === "paid").map((r) => r.data);
    const paidOut = payouts.filter((p) => p.data.status === "paid");
    const cards = sum(paid, (d) => d.fare - d.credit_used - d.refunded);
    const commission = sum(paid, (d) => shares(d.fare).platform);
    const drivers = sum(paid, earned) - sum(paidOut, (p) => p.data.amount);
    const given = sum(people, (p) => p.data.credit);
    const credit = given - sum(paid, (d) => d.credit_used);
    const returned = sum(paid, (d) => d.refunded + d.adjustment) + given;
    const own = people.filter((p) => p.row !== null && p.data.sample_id === "" && p.data.driver_status === "approved");
    const checks = await Promise.all(
      own.map(async ({ data: p }) => ({
        name: p.name,
        rides: sum(paid.filter((d) => d.driver_key === p.person_key && !d.simulated_driver), earned) - sum(paidOut.filter((o) => o.data.driver_key === p.person_key), (o) => o.data.amount),
        ledger: await this.money.owed(actor.scope, p.person_key),
      })),
    );
    return {
      lines: [
        { account: "cards", amount: cards },
        { account: "refunds", amount: returned },
        { account: "commission", amount: -commission },
        { account: "drivers", amount: -drivers },
        { account: "paid_out", amount: -sum(paidOut, (p) => p.data.amount) },
        { account: "credit", amount: -credit },
      ],
      taken: sum(paid, (d) => d.fare),
      paidRides: paid.length,
      payouts,
      checks,
    };
  }

  /** Pays a driver once. The action is written first, so a payout that stopped half way can be pressed again. */
  async payOut(actor: StaffActor, id: string, reason: string): Promise<void> {
    mustBe(actor, "payout.pay");
    const held = await this.records.one(actor, "payouts", id);
    if (held.data.status !== "requested") throw new RideError("conflict");
    const begun = (await this.records.all(actor, "actions", { field: "target_id", value: id })).find((a) => a.data.kind === "pay_out");
    const action = begun
      ? await this.records.own(actor, "actions", begun)
      : await this.support.log(actor, {
          action_key: `${actor.scope}:payout:${id}`,
          kind: "pay_out",
          state: "pending",
          target_kind: "payout",
          target_id: id,
          target_label: held.data.driver_name,
          before: "requested",
          after: "paid",
          amount: held.data.amount,
          reason,
        });
    // A sample driver has no account in the ledger, so only the visit's own drivers are booked there.
    if (!held.data.driver_key.startsWith("sample:")) await this.money.bookPayout(held.data);
    const own = await this.records.own(actor, "payouts", held);
    if (!(await this.records.payouts.patchIf(own.row, [eq("status", "requested")], { status: "paid", paid_at: this.now() }))) throw new RideError("conflict");
    await this.records.change("actions", action, { state: "done" });
  }

  // Contact messages

  private async readMessages(actor: StaffActor): Promise<HeldMessage[]> {
    const [own, answers] = await Promise.all([
      this.records.messages.find({ where: [eq("scope", actor.scope)], orderBy: { field: "sent_at", dir: "desc" }, limit: 100 }),
      this.records.all(actor, "actions"),
    ]);
    const closed = new Map(answers.filter((a) => a.data.kind === "close_message").map((a) => [a.data.target_id, a]));
    return [...own, ...sampleFor(actor.since).messages].map(({ id, data }) => ({ id, data, answer: closed.get(id) ?? null })).sort((a, b) => b.data.sent_at - a.data.sent_at);
  }

  async messages(actor: StaffActor): Promise<HeldMessage[]> {
    mustBe(actor, "message.work");
    return this.readMessages(actor);
  }

  async closeMessage(actor: StaffActor, id: string, reason: string): Promise<void> {
    mustBe(actor, "message.work");
    const message = (await this.readMessages(actor)).find((m) => m.id === id);
    if (!message) throw new RideError("not_found");
    if (message.answer || message.data.done) throw new RideError("conflict");
    await this.support.log(actor, { action_key: `${actor.scope}:message:${id}`, kind: "close_message", target_kind: "message", target_id: id, target_label: message.data.name, before: "Waiting", after: "Handled", reason });
  }

  // Audit trail

  /** Everything staff did, newest first. What riders and drivers sent themselves is on their case, not here. */
  async audit(actor: StaffActor, filter: AuditFilter): Promise<{ total: number; page: number; pages: number; actions: Audited[] }> {
    mustBe(actor, "audit.read");
    const words = filter.q.toLowerCase().split(/\s+/).filter(Boolean);
    const found = (await this.records.all(actor, "actions")).flatMap(audited).sort((a, b) => b.data.at - a.data.at).filter(({ data: a, row }) => {
      if (a.actor_role === "rider" || a.actor_role === "driver") return false;
      if (filter.role !== "all" && a.actor_role !== filter.role) return false;
      if (filter.about !== "all" && !ABOUT[filter.about].includes(a.kind)) return false;
      if (filter.from === "visit" && row === null) return false;
      const text = `${a.actor_name} ${a.target_label} ${a.reason} ${a.notice}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
    const page = Math.min(filter.page, pages);
    return { total: found.length, page, pages, actions: found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE) };
  }
}

/** One line of the audit trail. `decides` marks a manager's answer to money that support asked for. */
export interface Audited extends Held<ActionData> {
  decides: boolean;
}
const audited = (asked: Held<ActionData>): Audited[] => {
  const { decided_by, decided_at, decision } = asked.data;
  const lines: Audited[] = [{ ...asked, decides: false }];
  if (decided_by) lines.push({ ...asked, data: { ...asked.data, actor_role: "ops", actor_name: decided_by, at: decided_at, reason: decision }, decides: true });
  return lines;
};

const ABOUT: Record<Exclude<AuditFilter["about"], "all">, readonly ActionData["kind"][]> = {
  money: ["correct_fare", "refund", "adjust_driver", "credit", "pay_out"],
  rides: ["cancel", "reassign", "note", "evidence"],
  disputes: ["open_dispute", "take_dispute", "set_status", "set_priority", "reject_dispute", "message"],
  people: ["approve_driver", "decline_driver", "review_document", "suspend", "restore"],
  messages: ["close_message"],
};
