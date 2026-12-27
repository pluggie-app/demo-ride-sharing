import * as z from "zod";
import { TIERS } from "./fares";

/** The shapes the browser and the server share. Both sides parse with them. */
const Point = z.object({ lat: z.number(), lng: z.number() });
export const SpotInput = Point.extend({ label: z.string().trim().min(1).max(160) });
export type SpotInput = z.infer<typeof SpotInput>;

export const RouteInput = z.object({ from: Point, to: Point });
export const TripInput = z.object({
  requestKey: z.string().min(8).max(64),
  from: SpotInput,
  to: SpotInput,
  tier: z.enum(TIERS),
  card: z.enum(["approved", "declined"]),
});
export const CardInput = z.object({ card: z.enum(["approved", "declined"]) });
export const RatingInput = z.object({ stars: z.number().int().min(1).max(5), comment: z.string().trim().max(500) });
export const SignInInput = z.object({ email: z.email().max(200), password: z.string().min(1).max(200) });
export const SignUpInput = SignInInput.extend({ name: z.string().trim().min(1).max(80), password: z.string().min(8).max(200) });
export const DemoRole = z.enum(["rider", "driver", "staff"]);
export type DemoRole = z.infer<typeof DemoRole>;
export const DemoInput = z.object({ as: DemoRole });
export const DriverInput = z.object({
  name: z.string().trim().min(2).max(80),
  car: z.string().trim().min(2).max(60),
  plate: z.string().trim().min(2).max(12),
  tier: z.enum(TIERS),
});
export const OnlineInput = z.object({ at: Point.nullable() });
export const PositionInput = z.object({ at: Point });
export const DecisionInput = z.object({ approve: z.boolean() });
export const MessageInput = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.email().max(200),
  topic: z.enum(["ride", "driver", "account", "other"]),
  body: z.string().trim().min(5).max(2000),
});

export const PlaceView = Point.extend({ name: z.string(), area: z.string() });
export type PlaceView = z.infer<typeof PlaceView>;

export const QuoteView = z.object({
  distanceM: z.number(),
  durationS: z.number(),
  fares: z.record(z.enum(TIERS), z.number()),
});
export type QuoteView = z.infer<typeof QuoteView>;

export const TripStatusView = z.enum(["searching", "to_pickup", "waiting", "on_trip", "completed", "cancelled", "unmatched"]);
export const TripView = z.object({
  id: z.string(),
  status: TripStatusView,
  tier: z.enum(TIERS),
  from: SpotInput,
  to: SpotInput,
  distanceM: z.number(),
  durationS: z.number(),
  fare: z.number(),
  driverShare: z.number(),
  rider: z.object({ name: z.string(), simulated: z.boolean() }),
  driver: z.object({ name: z.string(), car: z.string(), plate: z.string(), simulated: z.boolean() }).nullable(),
  offerExpiresAt: z.number(),
  approachS: z.number(),
  start: Point.nullable(),
  car: Point.nullable(),
  requestedAt: z.number(),
  acceptedAt: z.number(),
  arrivedAt: z.number(),
  startedAt: z.number(),
  endedAt: z.number(),
  payment: z.enum(["none", "paid", "failed"]),
  paymentId: z.string(),
  stars: z.number(),
  comment: z.string(),
});
export type TripView = z.infer<typeof TripView>;

export const DriverView = z.object({
  id: z.string(),
  name: z.string(),
  status: z.enum(["none", "pending", "approved", "declined"]),
  tier: z.enum(TIERS),
  car: z.string(),
  plate: z.string(),
  online: z.boolean(),
  at: Point.nullable(),
  rating: z.number().nullable(),
  ratings: z.number(),
  appliedAt: z.number(),
});
export type DriverView = z.infer<typeof DriverView>;

export const MeView = z.object({
  signedIn: z.boolean(),
  demo: DemoRole.nullable(),
  name: z.string(),
  email: z.string(),
  staff: z.boolean(),
  driver: DriverView.nullable(),
});
export type MeView = z.infer<typeof MeView>;

export const TripAnswer = z.object({ now: z.number(), trip: TripView.nullable() });
export type TripAnswer = z.infer<typeof TripAnswer>;
export const HistoryAnswer = z.object({ trips: z.array(TripView) });
export const DriverAnswer = z.object({
  now: z.number(),
  driver: DriverView,
  trip: TripView.nullable(),
  ended: TripView.nullable(),
});
export type DriverAnswer = z.infer<typeof DriverAnswer>;

export const PayoutView = z.object({
  id: z.string(),
  driver: z.string(),
  amount: z.number(),
  status: z.enum(["requested", "paid"]),
  requestedAt: z.number(),
  paidAt: z.number(),
});
export type PayoutView = z.infer<typeof PayoutView>;
export const EarningsAnswer = z.object({
  now: z.number(),
  owed: z.number(),
  requested: z.number(),
  trips: z.array(TripView),
  payouts: z.array(PayoutView),
});
export type EarningsAnswer = z.infer<typeof EarningsAnswer>;

export const MessageView = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  topic: z.string(),
  body: z.string(),
  done: z.boolean(),
  sentAt: z.number(),
});
export const DeskAnswer = z.object({
  now: z.number(),
  trips: z.array(TripView),
  drivers: z.array(DriverView),
  payouts: z.array(PayoutView),
  messages: z.array(MessageView),
});
export type DeskAnswer = z.infer<typeof DeskAnswer>;

export const Places = z.object({ places: z.array(PlaceView) });
export const Place = z.object({ place: PlaceView });
export const AccountsView = z.object({ open: z.boolean() });
export const Done = z.object({ ok: z.literal(true) });
export const Failure = z.object({ error: z.object({ code: z.string(), message: z.string() }) });
