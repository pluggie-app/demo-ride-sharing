import { collectionOf } from "./rows";
import { TIERS, TIER_INFO } from "../shared/fares";

type Colour = "gray" | "blue" | "green" | "amber" | "red" | "violet";
interface Extra {
  required?: boolean;
  unique?: boolean;
  /** Shown but never typed over in the panel: only an action or the app changes it. */
  readOnly?: boolean;
  hidden?: boolean;
  prefix?: string;
  suffix?: string;
  min?: number;
}
type Info = Record<string, { label: string; color?: Colour }>;
type Field = Extra & { name: string; label: string } & (
    | { type: "text" | "number" | "boolean" | "date" | "json" }
    | { type: "enum"; options: string[]; optionInfo: Info }
    | { type: "relation"; targetCollection: string; labelField: string }
  );

const plain = (type: "text" | "number" | "boolean" | "date" | "json") => (name: string, label: string, extra: Extra = {}): Field => ({ name, label, type, ...extra });
const text = plain("text");
const number = plain("number");
const flag = plain("boolean");
const date = plain("date");
const json = plain("json");
/** Whole euros and cents, as people type them. The rules turn them into cents before any sum. */
const euros = (name: string, label: string, extra: Extra = {}): Field => number(name, label, { prefix: "€", min: 0, ...extra });
const choice = (name: string, label: string, info: Info, extra: Extra = {}): Field => ({ name, label, type: "enum", options: Object.keys(info), optionInfo: info, ...extra });
const link = (name: string, label: string, targetCollection: string, labelField: string, extra: Extra = {}): Field => ({ name, label, type: "relation", targetCollection: collectionOf(targetCollection), labelField, ...extra });

const locked = { readOnly: true };
const secret = { readOnly: true, hidden: true };
const reference = text("reference", "Reference", { required: true, unique: true, ...locked });
const source = choice("source", "Data", { sample: { label: "Sample", color: "gray" }, live: { label: "Live", color: "green" } }, { required: true, ...locked });
const tier = choice("tier", "Car class", Object.fromEntries(TIERS.map((t) => [t, { label: TIER_INFO[t].label }])));

export interface PanelCollection {
  name: string;
  displayName: string;
  labelField: string;
  publicWrite: false;
  access: { private: true };
  fields: Field[];
}
const collection = (name: string, displayName: string, labelField: string, fields: Field[]): PanelCollection => ({
  name: collectionOf(name),
  displayName,
  labelField,
  publicWrite: false,
  access: { private: true },
  fields,
});

/**
 * The company's books, as the staff panel shows them. Private demo visits never write here, so no
 * list needs a filter to keep them out. Parents come first: a relation needs its target.
 */
export const PANEL_COLLECTIONS: readonly PanelCollection[] = [
  collection("riders", "Riders", "name", [
    text("name", "Name", { required: true }),
    reference,
    choice("status", "Status", { active: { label: "Active", color: "green" }, suspended: { label: "Suspended", color: "red" } }, locked),
    text("notice", "Message to the rider"),
    number("rides", "Rides", locked),
    euros("credit", "Ride credit", locked),
    date("joined_at", "Joined", locked),
    source,
  ]),
  collection("drivers", "Drivers", "name", [
    text("name", "Name", { required: true }),
    reference,
    choice(
      "status",
      "Status",
      {
        pending: { label: "Waiting for approval", color: "amber" },
        approved: { label: "Approved", color: "green" },
        suspended: { label: "Suspended", color: "red" },
        declined: { label: "Declined", color: "gray" },
      },
      locked,
    ),
    text("car", "Car"),
    text("plate", "Plate"),
    tier,
    flag("licence_checked", "Licence checked"),
    flag("insurance_checked", "Insurance checked"),
    flag("registration_checked", "Registration checked"),
    number("rating", "Rating", locked),
    number("rides", "Rides", locked),
    text("notice", "Message to the driver", locked),
    date("applied_at", "Applied", locked),
    source,
  ]),
  collection("rides", "Rides", "reference", [
    reference,
    choice(
      "status",
      "Status",
      {
        searching: { label: "Finding a driver", color: "amber" },
        to_pickup: { label: "On the way", color: "blue" },
        waiting: { label: "At the pickup", color: "blue" },
        on_trip: { label: "On the ride", color: "violet" },
        completed: { label: "Completed", color: "green" },
        cancelled: { label: "Cancelled", color: "gray" },
        unmatched: { label: "No driver found", color: "red" },
      },
      locked,
    ),
    link("rider", "Rider", "riders", "name", { required: true, ...locked }),
    link("driver", "Driver", "drivers", "name", locked),
    text("from", "From", { required: true, ...locked }),
    text("to", "To", { required: true, ...locked }),
    { ...tier, ...locked },
    euros("fare", "Fare", locked),
    choice(
      "payment",
      "Payment",
      {
        none: { label: "Not charged", color: "gray" },
        paid: { label: "Paid", color: "green" },
        part_refunded: { label: "Partly refunded", color: "amber" },
        refunded: { label: "Refunded", color: "violet" },
        failed: { label: "Failed", color: "red" },
      },
      locked,
    ),
    euros("refunded", "Refunded", locked),
    euros("driver_extra", "Extra paid to the driver", locked),
    text("notice", "Message to the rider", locked),
    number("distance_km", "Distance", { suffix: "km", ...locked }),
    number("minutes", "Time", { suffix: "min", ...locked }),
    number("stars", "Stars", locked),
    text("comment", "Rider's comment", locked),
    text("staff_note", "Staff note"),
    date("requested_at", "Requested", locked),
    date("started_at", "Started", locked),
    date("ended_at", "Ended", locked),
    text("payment_id", "Payment id", secret),
    source,
  ]),
  collection("disputes", "Disputes", "reference", [
    reference,
    choice(
      "status",
      "Status",
      {
        open: { label: "Open", color: "red" },
        in_review: { label: "In review", color: "blue" },
        waiting: { label: "Waiting for an answer", color: "amber" },
        approval: { label: "Needs a manager", color: "violet" },
        resolved: { label: "Resolved", color: "green" },
      },
      locked,
    ),
    choice("priority", "Priority", { urgent: { label: "Urgent", color: "red" }, high: { label: "High", color: "amber" }, normal: { label: "Normal", color: "blue" }, low: { label: "Low", color: "gray" } }),
    text("owner", "Owner"),
    date("due_at", "Due"),
    choice("reason", "About", {
      fare: { label: "Fare" },
      route: { label: "Route" },
      wait: { label: "Waiting time" },
      cancelled: { label: "Cancelled ride" },
      behaviour: { label: "Behaviour" },
      safety: { label: "Safety" },
      vehicle: { label: "Vehicle" },
      lost_item: { label: "Lost item" },
      damage: { label: "Damage" },
      other: { label: "Other" },
    }),
    link("ride", "Ride", "rides", "reference", { required: true, ...locked }),
    link("rider", "Rider", "riders", "name", locked),
    link("driver", "Driver", "drivers", "name", locked),
    choice("opened_by", "Opened by", { rider: { label: "Rider" }, driver: { label: "Driver" } }, locked),
    text("summary", "What happened", { required: true, ...locked }),
    choice(
      "outcome",
      "Outcome",
      {
        none: { label: "Not decided", color: "gray" },
        refunded: { label: "Rider refunded", color: "violet" },
        driver_paid: { label: "Driver paid extra", color: "blue" },
        no_change: { label: "No change", color: "gray" },
      },
      locked,
    ),
    euros("refund", "Refund", locked),
    euros("driver_extra", "Extra paid to the driver", locked),
    text("answer", "Answer", locked),
    date("opened_at", "Opened", locked),
    date("closed_at", "Closed", locked),
    source,
  ]),
  collection("dispute_messages", "Dispute messages", "author", [
    link("dispute", "Dispute", "disputes", "reference", { required: true }),
    choice("sent_by", "From", { rider: { label: "Rider" }, driver: { label: "Driver" }, staff: { label: "Staff", color: "blue" } }, { required: true }),
    text("author", "Name", { required: true }),
    text("body", "Message", { required: true }),
    date("sent_at", "Sent"),
    text("message_key", "Key", { unique: true, ...secret }),
    source,
  ]),
  collection("payouts", "Payouts", "reference", [
    reference,
    link("driver", "Driver", "drivers", "name", { required: true, ...locked }),
    euros("amount", "Amount", { required: true, ...locked }),
    choice("status", "Status", { requested: { label: "Requested", color: "amber" }, paid: { label: "Paid", color: "green" } }, locked),
    date("requested_at", "Requested", locked),
    date("paid_at", "Paid", locked),
    source,
  ]),
  collection("staff_actions", "Staff decisions", "about", [
    text("about", "About", { required: true, ...locked }),
    text("action", "Decision", { required: true, ...locked }),
    choice("state", "State", { checking: { label: "Checking", color: "gray" }, started: { label: "Not finished", color: "red" }, done: { label: "Done", color: "green" } }, locked),
    text("person", "By", { required: true, ...locked }),
    text("reason", "Reason", locked),
    euros("amount", "Amount", locked),
    link("ride", "Ride", "rides", "reference", locked),
    link("dispute", "Dispute", "disputes", "reference", locked),
    link("driver", "Driver", "drivers", "name", locked),
    date("at", "Started", locked),
    date("done_at", "Finished", locked),
    text("revision", "Version read", secret),
    text("run_id", "Run", secret),
    text("run_key", "Run key", { required: true, unique: true, ...secret }),
    text("lock", "Lock", { required: true, unique: true, ...secret }),
    text("target", "Record", secret),
    json("input", "Input", secret),
    json("plan", "Plan", secret),
    source,
  ]),
];
