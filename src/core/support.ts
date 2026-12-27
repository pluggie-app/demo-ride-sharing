import * as z from "zod";

const text = z.string().nullish().transform((v) => v ?? "");
const num = z.number().nullish().transform((v) => v ?? 0);

export const StaffRole = z.enum(["support", "ops", "finance"]);
export type StaffRole = z.infer<typeof StaffRole>;

/** Everything staff can do, and the roles that may do it. The server asks this table and nothing else. */
export const PERMISSIONS = {
  "ride.read": ["support", "ops", "finance"],
  "ride.note": ["support", "ops", "finance"],
  "ride.cancel": ["support", "ops"],
  "ride.reassign": ["support", "ops"],
  "ride.correct_fare": ["support", "ops"],
  "ride.refund": ["support", "ops"],
  "refund.approve": ["ops"],
  "dispute.read": ["support", "ops", "finance"],
  "dispute.work": ["support", "ops"],
  "person.read": ["support", "ops", "finance"],
  "person.credit": ["support", "ops"],
  "person.suspend": ["ops"],
  "driver.review": ["ops"],
  "message.work": ["support", "ops"],
  "overview.read": ["support", "ops", "finance"],
  "finance.read": ["ops", "finance"],
  "payout.pay": ["finance"],
  "audit.read": ["ops", "finance"],
} as const satisfies Record<string, readonly StaffRole[]>;
export type Permission = keyof typeof PERMISSIONS;

export const may = (role: StaffRole, permission: Permission): boolean =>
  (PERMISSIONS[permission] as readonly StaffRole[]).includes(role);
export const permissionsOf = (role: StaffRole): Permission[] =>
  (Object.keys(PERMISSIONS) as Permission[]).filter((p) => may(role, p));

/** What a support agent may give back on one ride, all refunds together, before a manager must agree. */
export const REFUND_LIMIT = 500;
/** The most credit a support agent may give in one go. */
export const CREDIT_LIMIT = 1000;
/** The most a manager may give in one go. */
export const CREDIT_MOST = 20_000;
export const creditLimitOf = (role: StaffRole): number => (role === "ops" ? CREDIT_MOST : may(role, "person.credit") ? CREDIT_LIMIT : 0);

export const DisputeStatus = z.enum(["open", "in_review", "waiting", "approval", "refunded", "adjusted", "rejected"]);
export type DisputeStatus = z.infer<typeof DisputeStatus>;
export const CLOSED: readonly DisputeStatus[] = ["refunded", "adjusted", "rejected"];
export const isClosed = (s: DisputeStatus): boolean => CLOSED.includes(s);
export const Priority = z.enum(["low", "normal", "high", "urgent"]);
export type Priority = z.infer<typeof Priority>;
export const Party = z.enum(["rider", "driver", "staff"]);
export type Party = z.infer<typeof Party>;

export const DisputeReason = z.enum(["fare", "route", "wait", "cancelled", "behaviour", "safety", "vehicle", "lost_item", "damage", "other"]);
export type DisputeReason = z.infer<typeof DisputeReason>;

const HOUR = 60 * 60_000;
/** How long staff have to answer, by priority. */
export const DUE_MS: Record<Priority, number> = { urgent: 1 * HOUR, high: 4 * HOUR, normal: 24 * HOUR, low: 72 * HOUR };
export const PRIORITY_OF: Record<DisputeReason, Priority> = {
  safety: "urgent",
  behaviour: "high",
  damage: "high",
  fare: "normal",
  route: "normal",
  wait: "normal",
  cancelled: "normal",
  vehicle: "low",
  lost_item: "normal",
  other: "low",
};

export const DisputeData = z.object({
  dispute_key: z.string(),
  scope: z.string(),
  rev: num,
  sample_id: text,
  ride_id: z.string(),
  opened_by: Party,
  opener_name: z.string(),
  reason: DisputeReason,
  summary: z.string(),
  status: DisputeStatus,
  priority: Priority,
  owner: text,
  opened_at: z.number(),
  due_at: z.number(),
  closed_at: num,
  /** What the case gave back to the rider and took from the driver. */
  refund: num,
  adjustment: num,
  /** The answer both people see. */
  answer: text,
});
export type DisputeData = z.infer<typeof DisputeData>;
export interface Dispute {
  id: string;
  data: DisputeData;
}

export const ActionKind = z.enum([
  "note",
  "message",
  "evidence",
  "cancel",
  "reassign",
  "correct_fare",
  "refund",
  "adjust_driver",
  "open_dispute",
  "take_dispute",
  "set_status",
  "set_priority",
  "reject_dispute",
  "approve_driver",
  "decline_driver",
  "review_document",
  "suspend",
  "restore",
  "credit",
  "pay_out",
  "close_message",
]);
export type ActionKind = z.infer<typeof ActionKind>;
export const ActionState = z.enum(["pending", "done", "approval", "declined", "failed"]);
export const TargetKind = z.enum(["ride", "dispute", "person", "payout", "message"]);
export type TargetKind = z.infer<typeof TargetKind>;

/** One line of the audit trail. Only its state ever moves; what was asked, by whom and why stays. */
export const ActionData = z.object({
  action_key: z.string(),
  scope: z.string(),
  rev: num,
  kind: ActionKind,
  state: ActionState,
  target_kind: TargetKind,
  target_id: z.string(),
  target_label: z.string(),
  ride_id: text,
  dispute_id: text,
  /** A staff role, or "rider" or "driver" for what they send themselves. */
  actor_role: z.enum(["support", "ops", "finance", "rider", "driver"]),
  actor_name: z.string(),
  before: text,
  after: text,
  /** Why, for staff only. */
  reason: text,
  /** What the rider or driver is told. */
  notice: text,
  amount: num,
  driver_amount: num,
  at: z.number(),
  decided_by: text,
  decided_at: num,
  decision: text,
});
export type ActionData = z.infer<typeof ActionData>;
export interface Action {
  id: string;
  data: ActionData;
}
