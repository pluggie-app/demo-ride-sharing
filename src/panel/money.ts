import * as z from "zod";
import { PluggieError, type Gateway } from "../server/gateway";
import { CURRENCY, shares } from "../shared/fares";
import { cents, type Ride } from "./rows";

/** These books hold sample company data only, so they never touch the live side of the ledger. */
const account = (name: "cash" | "platform" | "simulated-driver" | "refunds"): string => `wayfare:demo:${name}`;
/** An answer that says no. Anything else, a timeout included, leaves open whether the step happened. */
const REFUSED = [402, 404, 409, 422];

/** Test payments and postings for the books. Every write carries a key, so a repeat changes nothing. */
export class BooksMoney {
  constructor(private readonly gateway: Gateway) {}

  /** The ride's test payment. A sample ride gets one, and its earlier movements, the first time it is needed. */
  async paymentOf(ride: Ride): Promise<string> {
    if (ride.payment_id !== "") return ride.payment_id;
    if (ride.source !== "sample") throw new Error(`ride ${ride.reference} is paid but has no payment`);
    const fare = cents(ride.fare);
    const { payment } = await this.gateway.svc(
      "payments",
      "POST",
      "/payments",
      { idempotencyKey: `wayfare-books-${ride.id}`, amount: fare, currency: CURRENCY, source: { service: "wayfare", ref: ride.id }, method: "fake:ok" },
      z.object({ payment: z.object({ id: z.string(), status: z.literal("succeeded") }) }),
    );
    const split = shares(fare);
    await this.post(`wayfare-books-fare-${ride.id}`, "Fare", { cash: -fare, "simulated-driver": split.driver, platform: split.platform });
    const refunded = cents(ride.refunded);
    if (refunded > 0) await this.refund(payment.id, `wayfare-books-before-${ride.id}`, refunded, "Refunded before");
    await this.giveBack(`wayfare-books-returned-${ride.id}`, refunded, cents(ride.driver_extra));
    return payment.id;
  }

  /** False when Payments says no, and then nothing moved. */
  async refund(paymentId: string, idempotencyKey: string, amount: number, reason: string): Promise<boolean> {
    try {
      await this.gateway.svc("payments", "POST", "/refunds", { idempotencyKey, paymentId, amount, reason }, z.unknown());
      return true;
    } catch (err) {
      if (err instanceof PluggieError && REFUSED.includes(err.status)) return false;
      throw err;
    }
  }

  async giveBack(idempotencyKey: string, toRider: number, toDriver: number): Promise<void> {
    if (toRider + toDriver > 0) await this.post(idempotencyKey, "Returned by staff", { cash: toRider, "simulated-driver": toDriver, refunds: -toRider - toDriver });
  }

  private async post(idempotencyKey: string, memo: string, amounts: Partial<Record<Parameters<typeof account>[0], number>>): Promise<void> {
    const entries = (Object.keys(amounts) as Array<keyof typeof amounts>).map((name) => ({ account: account(name), amount: amounts[name] ?? 0 })).filter((e) => e.amount !== 0);
    await this.gateway.svc("ledger", "POST", "/postings", { idempotencyKey, memo, entries }, z.unknown());
  }
}
