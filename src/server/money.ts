import * as z from "zod";
import { PluggieError, type Gateway } from "./gateway";
import { LEDGER_UNIT } from "./collections";
import { CURRENCY, shares } from "../shared/fares";
import { LIVE, type PayoutData } from "../core/people";
import type { Trip } from "../core/trip";

const side = (scope: string): string => (scope === LIVE ? "live" : "demo");

/** Test payments and the books behind them. Every write carries a key, so a repeat changes nothing. */
export class Money {
  constructor(private readonly gateway: Gateway) {}

  /** The payment's id, or null when the test card is declined. */
  async charge(trip: Trip, attempt: number): Promise<string | null> {
    try {
      const { payment } = await this.gateway.svc(
        "payments",
        "POST",
        "/payments/payments",
        {
          idempotencyKey: `wayfare-${trip.id}-${attempt}`,
          amount: trip.data.fare,
          currency: CURRENCY,
          source: { service: "wayfare", ref: trip.id },
          method: trip.data.card === "approved" ? "fake:ok" : "fake:decline",
        },
        z.object({ payment: z.object({ id: z.string(), status: z.string() }) }),
      );
      return payment.status === "succeeded" ? payment.id : null;
    } catch (err) {
      if (err instanceof PluggieError && err.code === "E_PAYMENT_DECLINED") return null;
      throw err;
    }
  }

  private driverAccount(scope: string, driverKey: string): string {
    return driverKey === "" ? `wayfare:${side(scope)}:simulated-driver` : `wayfare:${side(scope)}:driver:${driverKey}`;
  }

  private async open(key: string): Promise<void> {
    await this.gateway.svc("ledger", "POST", "/ledger/accounts", { key, unit: LEDGER_UNIT, allowNegative: false }, z.unknown());
  }

  async bookFare(trip: Trip): Promise<void> {
    const { scope, driver_key, simulated_driver, fare } = trip.data;
    const driver = this.driverAccount(scope, simulated_driver ? "" : driver_key);
    if (!simulated_driver) await this.open(driver);
    const split = shares(fare);
    await this.post(`wayfare-fare-${trip.id}`, "Fare", [
      { account: `wayfare:${side(scope)}:cash`, amount: -fare },
      { account: driver, amount: split.driver },
      { account: `wayfare:${side(scope)}:platform`, amount: split.platform },
    ]);
  }

  async bookPayout(payout: PayoutData): Promise<void> {
    await this.post(`wayfare-payout-${payout.payout_key}`, "Payout", [
      { account: this.driverAccount(payout.scope, payout.driver_key), amount: -payout.amount },
      { account: `wayfare:${side(payout.scope)}:paid-out`, amount: payout.amount },
    ]);
  }

  private async post(idempotencyKey: string, memo: string, entries: Array<{ account: string; amount: number }>): Promise<void> {
    await this.gateway.svc("ledger", "POST", "/ledger/postings", { idempotencyKey, memo, entries }, z.unknown());
  }

  /** What the books owe a driver. A driver without a paid trip has no account yet. */
  async owed(scope: string, driverKey: string): Promise<number> {
    try {
      const key = encodeURIComponent(this.driverAccount(scope, driverKey));
      const { posted } = await this.gateway.svc("ledger", "GET", `/ledger/accounts/${key}/balance`, undefined, z.object({ posted: z.number() }));
      return posted;
    } catch (err) {
      if (err instanceof PluggieError && err.code === "E_NOT_FOUND") return 0;
      throw err;
    }
  }
}
