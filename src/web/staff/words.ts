import type { Document } from "../../core/people";
import type { ActionKind, DisputeReason, DisputeStatus, Priority, StaffRole } from "../../core/support";
import type { ActionView } from "../../shared/staff";
import { STATUS_WORDS, euros } from "../ui";

export const ROLE_WORDS: Record<StaffRole | "rider" | "driver", string> = {
  support: "Support",
  ops: "Operations",
  finance: "Finance",
  rider: "Rider",
  driver: "Driver",
};
export const REASON_WORDS: Record<DisputeReason, string> = {
  fare: "Wrong fare",
  route: "Long way round",
  wait: "Waiting time",
  cancelled: "Cancellation",
  behaviour: "Behaviour",
  safety: "Safety",
  vehicle: "The car",
  lost_item: "Lost item",
  damage: "Damage",
  other: "Something else",
};
export const DISPUTE_WORDS: Record<DisputeStatus, string> = {
  open: "New",
  in_review: "In review",
  waiting: "Waiting for an answer",
  approval: "Needs approval",
  refunded: "Refunded",
  adjusted: "Driver pay changed",
  rejected: "Rejected",
};
export const PRIORITY_WORDS: Record<Priority, string> = { urgent: "Urgent", high: "High", normal: "Normal", low: "Low" };

export const DOCUMENT_WORDS: Record<Document, string> = { licence: "Driving licence", insurance: "Insurance", registration: "Car papers" };

export const ACTION_WORDS: Record<ActionKind, string> = {
  note: "Internal note",
  message: "Message",
  evidence: "Evidence",
  cancel: "Ride cancelled",
  reassign: "Driver changed",
  correct_fare: "Fare corrected",
  refund: "Refund",
  adjust_driver: "Driver pay changed",
  open_dispute: "Dispute opened",
  take_dispute: "Dispute taken",
  set_status: "Status changed",
  set_priority: "Priority changed",
  reject_dispute: "Dispute rejected",
  approve_driver: "Driver approved",
  decline_driver: "Driver declined",
  review_document: "Document checked",
  suspend: "Suspended",
  restore: "Restored",
  credit: "Credit given",
  pay_out: "Payout paid",
  close_message: "Message handled",
};
export const actionTitle = (a: ActionView): string => {
  const money = a.kind === "refund" || a.kind === "correct_fare" || a.kind === "adjust_driver" || a.kind === "credit" || a.kind === "pay_out";
  if (a.state === "approval") return `${ACTION_WORDS[a.kind]}, waiting for approval`;
  if (a.state === "declined") return `${ACTION_WORDS[a.kind]}, declined`;
  if (a.state === "failed") return `${ACTION_WORDS[a.kind]}, failed`;
  if (a.state === "pending" && money) return `${ACTION_WORDS[a.kind]}, not finished`;
  return ACTION_WORDS[a.kind];
};

const MONEY: readonly ActionKind[] = ["refund", "correct_fare", "adjust_driver", "credit", "pay_out"];
const words: Record<string, string> = { ...STATUS_WORDS, ...DISPUTE_WORDS, ...PRIORITY_WORDS, ...DOCUMENT_WORDS, pending: "Applied", approved: "Approved", declined: "Declined" };
/** What an action changed, in words: a status, a name, or an amount. */
export const changeOf = (a: ActionView): { before: string; after: string } | null => {
  if (a.before === "" && a.after === "") return null;
  const say = (v: string): string => (MONEY.includes(a.kind) && /^-?\d+$/.test(v) ? euros(Number(v)) : (words[v] ?? v));
  return { before: say(a.before), after: say(a.after) };
};

export const moneyWords = (toRider: number, toDriver: number): string =>
  [
    toRider > 0 && `${euros(toRider)} back to the rider`,
    toDriver > 0 && `${euros(toDriver)} extra to the driver`,
    toDriver < 0 && `${euros(-toDriver)} taken from the driver`,
  ]
    .filter(Boolean)
    .join(", ");

/** "3 h", "2 d": short enough for a table. */
export const span = (ms: number): string => {
  const m = Math.max(1, Math.round(Math.abs(ms) / 60_000));
  if (m < 60) return `${m} min`;
  return m < 48 * 60 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} d`;
};
