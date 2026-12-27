import { TripStatus, PaymentStatus, TestCard } from "../core/trip";
import { DriverStatus, PayoutStatus } from "../core/people";
import { ActionKind, ActionState, DisputeReason, DisputeStatus, Party, Priority, TargetKind } from "../core/support";
import { TIERS } from "../shared/fares";

interface Field {
  name: string;
  label: string;
  type: "text" | "number" | "boolean" | "enum";
  required?: boolean;
  unique?: boolean;
  options?: readonly string[];
}

const label = (name: string): string => (name[0] ?? "").toUpperCase() + name.slice(1).replaceAll("_", " ");
const text = (name: string, extra: Partial<Field> = {}): Field => ({ name, label: label(name), type: "text", ...extra });
const number = (name: string): Field => ({ name, label: label(name), type: "number" });
const flag = (name: string): Field => ({ name, label: label(name), type: "boolean" });
const choice = (name: string, options: readonly string[]): Field => ({ name, label: label(name), type: "enum", options });
const required = { required: true };
const key = { required: true, unique: true };

/** The Content collections Wayfare keeps its data in. Nothing in them is publicly readable. */
export const COLLECTIONS: ReadonlyArray<{ name: string; label: string; fields: Field[] }> = [
  {
    name: "wf_trips",
    label: "Wayfare trips",
    fields: [
      text("request_key", key),
      text("scope", required),
      number("rev"),
      choice("status", TripStatus.options),
      choice("tier", TIERS),
      ...["rider_key", "rider_name", "from_label", "to_label"].map((n) => text(n, required)),
      ...["driver_key", "driver_name", "driver_car", "driver_plate", "declined_by", "payment_id", "comment"].map((n) => text(n)),
      flag("simulated_rider"),
      flag("simulated_driver"),
      ...["from_lat", "from_lng", "to_lat", "to_lng", "distance_m", "duration_s", "fare"].map(number),
      ...["approach_s", "start_lat", "start_lng", "car_lat", "car_lng", "car_at", "stars", "payment_tries"].map(number),
      ...["requested_at", "offer_expires_at", "accepted_at", "arrived_at", "started_at", "ended_at"].map(number),
      choice("card", TestCard.options),
      choice("payment_status", PaymentStatus.options),
      ...["refunded", "adjustment", "credit_used"].map(number),
      ...["refund_notice", "adjustment_notice", "cancelled_by", "cancel_notice", "sample_id"].map((n) => text(n)),
    ],
  },
  {
    name: "wf_people",
    label: "Wayfare people",
    fields: [
      text("person_key", key),
      text("scope", required),
      text("name", required),
      flag("is_staff"),
      choice("driver_status", DriverStatus.options),
      choice("tier", TIERS),
      text("car"),
      text("plate"),
      ...["applied_at", "online_until", "lat", "lng", "seen_at", "stars_total", "stars_count", "created_at", "credit"].map(number),
      flag("suspended"),
      ...["suspend_notice", "documents_ok", "sample_id"].map((n) => text(n)),
    ],
  },
  {
    name: "wf_payouts",
    label: "Wayfare payouts",
    fields: [
      text("payout_key", key),
      text("scope", required),
      text("driver_key", required),
      text("driver_name", required),
      number("amount"),
      choice("status", PayoutStatus.options),
      number("requested_at"),
      number("paid_at"),
    ],
  },
  {
    name: "wf_messages",
    label: "Wayfare messages",
    fields: [
      text("scope", required),
      text("name", required),
      text("email", required),
      text("topic", required),
      text("body", required),
      flag("done"),
      number("sent_at"),
    ],
  },
  {
    name: "wf_disputes",
    label: "Wayfare disputes",
    fields: [
      text("dispute_key", key),
      ...["scope", "ride_id", "opener_name", "summary"].map((n) => text(n, required)),
      ...["sample_id", "owner", "answer"].map((n) => text(n)),
      choice("opened_by", Party.options),
      choice("reason", DisputeReason.options),
      choice("status", DisputeStatus.options),
      choice("priority", Priority.options),
      ...["rev", "opened_at", "due_at", "closed_at", "refund", "adjustment"].map(number),
    ],
  },
  {
    name: "wf_actions",
    label: "Wayfare staff actions",
    fields: [
      text("action_key", key),
      ...["scope", "target_id", "target_label", "actor_role", "actor_name"].map((n) => text(n, required)),
      ...["ride_id", "dispute_id", "before", "after", "reason", "notice", "decided_by", "decision"].map((n) => text(n)),
      choice("kind", ActionKind.options),
      choice("state", ActionState.options),
      choice("target_kind", TargetKind.options),
      ...["rev", "amount", "driver_amount", "at", "decided_at"].map(number),
    ],
  },
];

/** Ledger accounts every trip posts to. Demo money never touches the live ones. */
export const LEDGER_UNIT = "wayfare_eur_cents";
export const LEDGER_ACCOUNTS = ["live", "demo"].flatMap((side) => [
  { key: `wayfare:${side}:cash`, unit: LEDGER_UNIT, allowNegative: true },
  { key: `wayfare:${side}:platform`, unit: LEDGER_UNIT, allowNegative: false },
  { key: `wayfare:${side}:paid-out`, unit: LEDGER_UNIT, allowNegative: false },
  { key: `wayfare:${side}:simulated-driver`, unit: LEDGER_UNIT, allowNegative: false },
  { key: `wayfare:${side}:refunds`, unit: LEDGER_UNIT, allowNegative: true },
  { key: `wayfare:${side}:credits`, unit: LEDGER_UNIT, allowNegative: false },
]);
