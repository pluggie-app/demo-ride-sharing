import * as z from "zod";
import { REFUND_LIMIT } from "../core/support";
import { TIERS } from "../shared/fares";
import { cents, fromCents, type Books, type Dispute, type Driver, type Plan, type Ride } from "./rows";

export type RefusalCode =
  | "bad_request"
  | "not_found"
  | "changed"
  | "busy"
  | "unfinished"
  | "not_paid"
  | "over_refund"
  | "over_limit"
  | "amount_needed"
  | "amount_unwanted"
  | "answer_needed"
  | "closed"
  | "not_active"
  | "too_late"
  | "no_driver"
  | "two_drivers"
  | "same_driver"
  | "small_car"
  | "papers_missing"
  | "wrong_status"
  | "driver_busy"
  | "payment_refused";

/** The action is refused and nothing has moved. The Function turns the code into a sentence. */
export class Refusal extends Error {
  constructor(
    readonly code: RefusalCode,
    readonly detail = "",
  ) {
    super(code);
  }
}

export interface Order {
  input: Record<string, unknown>;
  reason: string;
  person: string;
  now: string;
}

function read<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new Refusal("bad_request", parsed.error.issues[0]?.path.join("."));
  return parsed.data;
}
const plan = (part: Pick<Plan, "said"> & Partial<Plan>): Plan => ({ money: null, writes: [], message: null, ...part });
const Amount = z.number().positive().max(100_000);

function refundOf(ride: Ride, asked: number | undefined, limit: number): { amount: number; change: Record<string, unknown> } {
  if (ride.status !== "completed" || (ride.payment !== "paid" && ride.payment !== "part_refunded")) throw new Refusal("not_paid");
  const before = cents(ride.refunded);
  const left = cents(ride.fare) - before;
  const amount = asked === undefined ? left : cents(asked);
  if (amount <= 0) throw new Refusal("amount_needed");
  if (amount > left) throw new Refusal("over_refund", String(left));
  if (before + cents(ride.driver_extra) + amount > limit) throw new Refusal("over_limit");
  return { amount, change: { refunded: fromCents(before + amount), payment: amount === left ? "refunded" : "part_refunded" } };
}

const limited = (max: number) => (ride: Ride, order: Order): Plan => {
  const { amount, notice } = read(z.object({ amount: Amount.optional(), notice: z.string().trim().min(1).max(500) }), order.input);
  const refund = refundOf(ride, amount, max);
  return plan({
    money: { ride: ride.id, toRider: refund.amount, toDriver: 0, reason: order.reason },
    writes: [{ table: "rides", id: ride.id, data: { ...refund.change, notice } }],
    said: { is: "refunded", amount: refund.amount, ride: ride.reference },
  });
};

const Resolution = z.object({
  outcome: z.enum(["Refund the rider", "Pay the driver", "No change"]),
  amount: Amount.optional(),
  answer: z.string().trim().max(500).default(""),
});

const resolved = (max: number) => async (dispute: Dispute, order: Order, books: Books): Promise<Plan> => {
  if (dispute.status === "resolved") throw new Refusal("closed");
  const { outcome, amount, answer } = read(Resolution, order.input);
  if (answer === "") throw new Refusal("answer_needed");
  const close = (data: Record<string, unknown>) => ({ table: "disputes" as const, id: dispute.id, data: { status: "resolved", answer, closed_at: order.now, ...data } });
  const message = { dispute: dispute.id, author: order.person, body: answer, source: dispute.source };
  if (outcome === "No change") {
    if (amount !== undefined) throw new Refusal("amount_unwanted");
    return plan({ writes: [close({ outcome: "no_change" })], message, said: { is: "rejected", dispute: dispute.reference } });
  }
  const ride = await books.get("rides", dispute.ride);
  if (!ride) throw new Refusal("not_found");
  if (outcome === "Refund the rider") {
    const refund = refundOf(ride, amount, max);
    return plan({
      money: { ride: ride.id, toRider: refund.amount, toDriver: 0, reason: order.reason },
      writes: [{ table: "rides", id: ride.id, data: { ...refund.change, notice: answer } }, close({ outcome: "refunded", refund: fromCents(refund.amount) })],
      message,
      said: { is: "refunded", amount: refund.amount, ride: ride.reference },
    });
  }
  if (amount === undefined) throw new Refusal("amount_needed");
  if (ride.driver === "") throw new Refusal("no_driver");
  const extra = cents(amount);
  const before = cents(ride.driver_extra);
  if (cents(ride.refunded) + before + extra > max) throw new Refusal("over_limit");
  return plan({
    money: { ride: ride.id, toRider: 0, toDriver: extra, reason: order.reason },
    writes: [{ table: "rides", id: ride.id, data: { driver_extra: fromCents(before + extra) } }, close({ outcome: "driver_paid", driver_extra: fromCents(extra) })],
    message,
    said: { is: "driver_paid", amount: extra, ride: ride.reference },
  });
};

const BEFORE_THE_RIDE: ReadonlyArray<Ride["status"]> = ["searching", "to_pickup", "waiting"];

function cancelRide(ride: Ride, order: Order): Plan {
  if (![...BEFORE_THE_RIDE, "on_trip"].includes(ride.status)) throw new Refusal("not_active");
  const { notice } = read(z.object({ notice: z.string().trim().min(1).max(500) }), order.input);
  return plan({
    writes: [{ table: "rides", id: ride.id, data: { status: "cancelled", payment: "none", ended_at: order.now, notice } }],
    said: { is: "cancelled", ride: ride.reference },
  });
}

async function reassign(ride: Ride, order: Order, books: Books): Promise<Plan> {
  if (!BEFORE_THE_RIDE.includes(ride.status)) throw new Refusal(ride.status === "on_trip" ? "too_late" : "not_active");
  const { driver: asked } = read(z.object({ driver: z.string().trim().min(2).max(100) }), order.input);
  const same = (v: string): boolean => v.toLowerCase() === asked.toLowerCase();
  const matches = (await books.find("drivers", { status: "approved" }, 200)).filter((d) => same(d.name) || same(d.plate) || same(d.reference));
  const [driver] = matches;
  if (!driver) throw new Refusal("no_driver");
  if (matches.length > 1) throw new Refusal("two_drivers");
  if (driver.id === ride.driver) throw new Refusal("same_driver");
  if (TIERS.indexOf(driver.tier) < TIERS.indexOf(ride.tier)) throw new Refusal("small_car");
  return plan({
    writes: [{ table: "rides", id: ride.id, data: { driver: driver.id, status: "to_pickup" } }],
    said: { is: "reassigned", ride: ride.reference, driver: driver.name },
  });
}

const review = (from: Driver["status"], to: Driver["status"]) => async (driver: Driver, order: Order, books: Books): Promise<Plan> => {
  if (driver.status !== from) throw new Refusal("wrong_status");
  const { notice } = read(z.object({ notice: z.string().trim().max(500).default("") }), order.input);
  if (from === "pending" && to === "approved") {
    const missing = [driver.licence_checked ? "" : "licence", driver.insurance_checked ? "" : "insurance", driver.registration_checked ? "" : "registration"].filter(Boolean);
    if (missing.length > 0) throw new Refusal("papers_missing", missing.join(", "));
  }
  if (to === "suspended") {
    const rides = await books.find("rides", { driver: driver.id }, 200);
    if (rides.some((r) => r.status === "on_trip" || BEFORE_THE_RIDE.includes(r.status))) throw new Refusal("driver_busy");
  }
  return plan({ writes: [{ table: "drivers", id: driver.id, data: { status: to, notice } }], said: { is: "driver", name: driver.name, status: to } });
};

type Decide<R> = (record: R, order: Order, books: Books) => Plan | Promise<Plan>;

/**
 * Every action the panel can call, by the collection it stands on. A panel role holds an action by
 * its name, so the small and the unlimited refund are two actions and not one with a role check.
 */
export const ACTIONS = {
  rides: { refund: limited(REFUND_LIMIT), refundAny: limited(Infinity), cancelRide, reassign },
  disputes: { resolve: resolved(REFUND_LIMIT), resolveAny: resolved(Infinity) },
  drivers: { approve: review("pending", "approved"), decline: review("pending", "declined"), suspend: review("approved", "suspended"), restore: review("suspended", "approved") },
} as const satisfies { rides: Record<string, Decide<Ride>>; disputes: Record<string, Decide<Dispute>>; drivers: Record<string, Decide<Driver>> };
export type Subject = keyof typeof ACTIONS;
