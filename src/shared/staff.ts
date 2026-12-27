import * as z from "zod";
import { ActionKind, CREDIT_MOST, ActionState, DisputeReason, DisputeStatus, Party, Priority, TargetKind } from "../core/support";
import { DOCUMENTS, DriverStatus } from "../core/people";
import { PayoutView, TripStatusView, TripView } from "./api";
import { TIERS } from "./fares";

/** The shapes of the staff panel. The browser and the server parse with the same ones. */

/** What people read out on the phone: short, and the same everywhere. */
export const refOf = (id: string): string => `W-${id.slice(-6).toUpperCase()}`;

const reason = z.string().trim().min(3).max(500);
const notice = z.string().trim().min(3).max(500);
const cents = z.number().int().min(0).max(100_000);

export const RIDE_STATES = ["all", "active", "completed", "cancelled", "unmatched", "refunded", "disputed", "unpaid"] as const;
export const PERIODS = ["day", "week", "all"] as const;
export const PAGE_SIZE = 40;
export const RideFilter = z.object({
  q: z.string().trim().max(80).default(""),
  state: z.enum(RIDE_STATES).default("all"),
  tier: z.enum(["any", ...TIERS]).default("any"),
  period: z.enum(PERIODS).default("all"),
  page: z.coerce.number().int().min(1).max(500).default(1),
});
export type RideFilter = z.infer<typeof RideFilter>;

export const NoteInput = z.object({ reason, evidence: z.boolean().default(false) });
export const WhyInput = z.object({ reason, notice });
export const ReassignInput = WhyInput.extend({ driverId: z.uuid() });
export const FareInput = WhyInput.extend({ fare: cents });
export const MoneyInput = WhyInput.extend({ toRider: cents, toDriver: z.number().int().min(-100_000).max(100_000) });
export const OpenDisputeInput = z.object({ reason: DisputeReason, summary: z.string().trim().min(5).max(500), priority: Priority });
export const ReportInput = z.object({ reason: DisputeReason, summary: z.string().trim().min(5).max(500) });
export const ReplyInput = z.object({ notice, ask: z.boolean() });
export const AnswerInput = z.object({ notice });
export const PriorityInput = z.object({ priority: Priority, reason });
export const DecideInput = z.object({ agree: z.boolean(), decision: reason });

export const PEOPLE = ["all", "riders", "drivers", "applicants", "suspended"] as const;
export const PeopleFilter = RideFilter.pick({ q: true, page: true }).extend({ who: z.enum(PEOPLE).default("all") });
export type PeopleFilter = z.infer<typeof PeopleFilter>;
export const ReasonInput = z.object({ reason });
export const CreditInput = WhyInput.extend({ amount: z.number().int().min(1).max(CREDIT_MOST) });
export const DocumentInput = z.object({ document: z.enum(DOCUMENTS) });
export const DriverDecisionInput = WhyInput.extend({ approve: z.boolean() });

export const RideRow = z.object({
  id: z.string(),
  sample: z.boolean(),
  status: TripStatusView,
  tier: z.enum(TIERS),
  from: z.string(),
  to: z.string(),
  rider: z.string(),
  driver: z.string(),
  fare: z.number(),
  refunded: z.number(),
  payment: z.enum(["none", "paid", "failed"]),
  requestedAt: z.number(),
  dispute: DisputeStatus.nullable(),
});
export type RideRow = z.infer<typeof RideRow>;
export const RidesAnswer = z.object({ now: z.number(), total: z.number(), page: z.number(), pages: z.number(), rides: z.array(RideRow) });
export type RidesAnswer = z.infer<typeof RidesAnswer>;

export const ActionView = z.object({
  id: z.string(),
  sample: z.boolean(),
  kind: ActionKind,
  state: ActionState,
  target: z.object({ kind: TargetKind, id: z.string(), label: z.string() }),
  rideId: z.string(),
  disputeId: z.string(),
  role: z.string(),
  name: z.string(),
  before: z.string(),
  after: z.string(),
  reason: z.string(),
  notice: z.string(),
  toRider: z.number(),
  toDriver: z.number(),
  at: z.number(),
  decidedBy: z.string(),
  decidedAt: z.number(),
  decision: z.string(),
});
export type ActionView = z.infer<typeof ActionView>;

export const DisputeView = z.object({
  id: z.string(),
  sample: z.boolean(),
  rideId: z.string(),
  openedBy: Party,
  opener: z.string(),
  reason: DisputeReason,
  summary: z.string(),
  status: DisputeStatus,
  priority: Priority,
  owner: z.string(),
  openedAt: z.number(),
  dueAt: z.number(),
  closedAt: z.number(),
  refund: z.number(),
  adjustment: z.number(),
  answer: z.string(),
});
export type DisputeView = z.infer<typeof DisputeView>;
export const DisputeRow = DisputeView.extend({ route: z.string(), fare: z.number() });
export type DisputeRow = z.infer<typeof DisputeRow>;
/** The work that waits: every case, and the money a manager must agree to. */
export const DisputesAnswer = z.object({ now: z.number(), disputes: z.array(DisputeRow), approvals: z.array(ActionView) });
export type DisputesAnswer = z.infer<typeof DisputesAnswer>;

export const StaffRide = TripView.extend({
  sample: z.boolean(),
  riderId: z.string(),
  driverId: z.string(),
  adjustment: z.number(),
  platformShare: z.number(),
  left: z.number(),
});
export type StaffRide = z.infer<typeof StaffRide>;
export const RideAnswer = z.object({ now: z.number(), ride: StaffRide, actions: z.array(ActionView), disputes: z.array(DisputeView) });
export type RideAnswer = z.infer<typeof RideAnswer>;
export const DisputeAnswer = z.object({ now: z.number(), dispute: DisputeView, ride: StaffRide, actions: z.array(ActionView) });
export type DisputeAnswer = z.infer<typeof DisputeAnswer>;
export const DriversAnswer = z.object({ drivers: z.array(z.object({ id: z.string(), name: z.string(), car: z.string(), tier: z.enum(TIERS), sample: z.boolean() })) });
export const OpenedAnswer = z.object({ id: z.string() });
/** Whether the money moved, or waits for a manager. */
export const MoneyAnswer = z.object({ state: ActionState });

export const PersonRow = z.object({
  id: z.string(),
  sample: z.boolean(),
  name: z.string(),
  /** "none" for a rider. */
  driver: DriverStatus,
  suspended: z.boolean(),
  tier: z.enum(TIERS),
  car: z.string(),
  plate: z.string(),
  rating: z.number().nullable(),
  credit: z.number(),
  rides: z.number(),
  finished: z.number(),
  cancelled: z.number(),
  fares: z.number(),
  lastAt: z.number(),
});
export type PersonRow = z.infer<typeof PersonRow>;
export const PeopleAnswer = z.object({ now: z.number(), total: z.number(), page: z.number(), pages: z.number(), people: z.array(PersonRow) });
export type PeopleAnswer = z.infer<typeof PeopleAnswer>;
export const PersonAnswer = z.object({
  now: z.number(),
  person: PersonRow.extend({
    online: z.boolean(),
    since: z.number(),
    appliedAt: z.number(),
    suspendNotice: z.string(),
    checked: z.array(z.enum(DOCUMENTS)),
    creditLeft: z.number(),
    /** The most this role may give at once. */
    creditLimit: z.number(),
  }),
  rides: z.array(RideRow),
  disputes: z.array(DisputeView),
  actions: z.array(ActionView),
  payouts: z.array(PayoutView),
});
export type PersonAnswer = z.infer<typeof PersonAnswer>;

export const NEEDS = ["late", "unowned", "approval", "applicant", "payout", "message", "unpaid"] as const;
export type NeedKind = (typeof NEEDS)[number];
/** One day of 24 hours that starts at `from`. */
export const DayView = z.object({
  from: z.number(),
  rides: z.number(),
  finished: z.number(),
  cancelled: z.number(),
  unmatched: z.number(),
  fares: z.number(),
  commission: z.number(),
  refunded: z.number(),
  /** From the request to the car at the door, on average. */
  waitS: z.number(),
});
export type DayView = z.infer<typeof DayView>;
export const OverviewAnswer = z.object({
  now: z.number(),
  today: DayView,
  before: DayView,
  days: z.array(DayView),
  active: z.array(StaffRide),
  idle: z.array(z.object({ id: z.string(), name: z.string(), lat: z.number(), lng: z.number() })),
  needs: z.array(z.object({ kind: z.enum(NEEDS), count: z.number() })),
});
export type OverviewAnswer = z.infer<typeof OverviewAnswer>;

/** Positive is what the company holds or spent, negative what it owes or earned, so the lines sum to zero. */
export const LedgerLine = z.object({ account: z.enum(["cards", "refunds", "commission", "drivers", "paid_out", "credit"]), amount: z.number() });
export type LedgerLine = z.infer<typeof LedgerLine>;
export const PayoutRow = PayoutView.extend({ sample: z.boolean(), driverId: z.string() });
export type PayoutRow = z.infer<typeof PayoutRow>;
export const FinanceAnswer = z.object({
  now: z.number(),
  taken: z.number(),
  paidRides: z.number(),
  lines: z.array(LedgerLine),
  payouts: z.array(PayoutRow),
  checks: z.array(z.object({ name: z.string(), rides: z.number(), ledger: z.number() })),
});
export type FinanceAnswer = z.infer<typeof FinanceAnswer>;
export const PayInput = z.object({ reason: z.string().trim().max(500).default("") });

export const MessageRow = z.object({
  id: z.string(),
  sample: z.boolean(),
  name: z.string(),
  email: z.string(),
  topic: z.string(),
  body: z.string(),
  sentAt: z.number(),
  handled: z.object({ by: z.string(), at: z.number(), note: z.string() }).nullable(),
});
export type MessageRow = z.infer<typeof MessageRow>;
export const MessagesAnswer = z.object({ now: z.number(), messages: z.array(MessageRow) });
export type MessagesAnswer = z.infer<typeof MessagesAnswer>;

export const AuditFilter = RideFilter.pick({ q: true, page: true }).extend({
  role: z.enum(["all", "support", "ops", "finance"]).default("all"),
  about: z.enum(["all", "money", "rides", "disputes", "people", "messages"]).default("all"),
  from: z.enum(["all", "visit"]).default("all"),
});
export type AuditFilter = z.infer<typeof AuditFilter>;
/** `decides` marks a manager's answer to money that support asked for. */
export const AuditLine = ActionView.extend({ decides: z.boolean() });
export type AuditLine = z.infer<typeof AuditLine>;
export const AuditAnswer = z.object({ now: z.number(), total: z.number(), page: z.number(), pages: z.number(), actions: z.array(AuditLine) });
export type AuditAnswer = z.infer<typeof AuditAnswer>;

/** A rider's or driver's own case, as they may see it. */
export const CaseView = z.object({
  reason: DisputeReason,
  summary: z.string(),
  status: z.enum(["received", "looking", "waiting", "closed"]),
  outcome: z.enum(["refunded", "adjusted", "rejected"]).nullable(),
  refund: z.number(),
  adjustment: z.number(),
  answer: z.string(),
  openedAt: z.number(),
  messages: z.array(z.object({ id: z.string(), mine: z.boolean(), from: z.string(), text: z.string(), at: z.number() })),
});
export type CaseView = z.infer<typeof CaseView>;
export const CaseAnswer = z.object({ now: z.number(), case: CaseView.nullable() });
export type CaseAnswer = z.infer<typeof CaseAnswer>;
