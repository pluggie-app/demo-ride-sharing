import * as z from "zod";
import { TIERS } from "../shared/fares";

export const TripStatus = z.enum([
  "searching",
  "to_pickup",
  "waiting",
  "on_trip",
  "completed",
  "cancelled",
  "unmatched",
]);
export type TripStatus = z.infer<typeof TripStatus>;
export const ACTIVE: readonly TripStatus[] = ["searching", "to_pickup", "waiting", "on_trip"];
export const isActive = (s: TripStatus): boolean => ACTIVE.includes(s);

export const PaymentStatus = z.enum(["none", "paid", "failed"]);
export const TestCard = z.enum(["approved", "declined"]);
export type TestCard = z.infer<typeof TestCard>;

const text = z.string().nullish().transform((v) => v ?? "");
const num = z.number().nullish().transform((v) => v ?? 0);
const flag = z.boolean().nullish().transform((v) => v ?? false);

/** One trip row. Its whole state is on the row, so one guarded write moves it on. */
export const TripData = z.object({
  request_key: z.string(),
  /** Raised by every write, so two writers can never both win. */
  rev: num,
  scope: z.string(),
  status: TripStatus,
  tier: z.enum(TIERS),
  rider_key: z.string(),
  rider_name: z.string(),
  simulated_rider: flag,
  /** Who holds the offer while searching, then who drives. */
  driver_key: text,
  driver_name: text,
  driver_car: text,
  driver_plate: text,
  simulated_driver: flag,
  offer_expires_at: num,
  declined_by: text,
  from_label: z.string(),
  from_lat: z.number(),
  from_lng: z.number(),
  to_label: z.string(),
  to_lat: z.number(),
  to_lng: z.number(),
  distance_m: z.number(),
  duration_s: z.number(),
  fare: z.number(),
  approach_s: num,
  start_lat: num,
  start_lng: num,
  car_lat: num,
  car_lng: num,
  car_at: num,
  requested_at: z.number(),
  accepted_at: num,
  arrived_at: num,
  started_at: num,
  ended_at: num,
  card: TestCard,
  payment_status: PaymentStatus,
  payment_id: text,
  payment_tries: num,
  stars: num,
  comment: text,
  /** Given back to the rider and taken from the driver by staff, all together. */
  refunded: num,
  refund_notice: text,
  adjustment: num,
  adjustment_notice: text,
  credit_used: num,
  /** The staff member who ended it, when staff did. */
  cancelled_by: text,
  cancel_notice: text,
  /** Set on a visit's own copy of a ride from the sample history. */
  sample_id: text,
});
export type TripData = z.infer<typeof TripData>;
export interface Trip {
  id: string;
  data: TripData;
}

/** How long a driver has to answer an offer. */
export const OFFER_MS = 20_000;
/** How long real drivers are looked for before the simulated driver steps in. */
export const SIMULATED_AFTER_MS = 6_000;
/** Simulated cars and simulated drives run this many times faster than the real street. */
export const PACE = 6;
export const BOARDING_MS = 5_000;
/** A search nobody follows any more is closed after this. */
export const SEARCH_LIMIT_MS = 5 * 60_000;

export const legMs = (seconds: number): number => Math.max(8_000, (seconds * 1000) / PACE);

/**
 * Where a trip with a simulated driver stands at `now`. Everything follows from the time it was
 * accepted, so a closed tab catches up on the next read. Trips with a person driving never move here.
 */
export function advance(data: TripData, now: number): TripData {
  if (!data.simulated_driver || !isActive(data.status) || data.status === "searching") return data;
  const arrived = data.accepted_at + legMs(data.approach_s);
  const started = arrived + BOARDING_MS;
  const ended = started + legMs(data.duration_s);
  if (now >= ended)
    return { ...data, status: "completed", arrived_at: arrived, started_at: started, ended_at: ended };
  if (now >= started)
    return { ...data, status: "on_trip", arrived_at: arrived, started_at: started };
  if (now >= arrived) return { ...data, status: "waiting", arrived_at: arrived };
  return data;
}

/** Which way a driver may move a trip on, and from where. */
export const DRIVER_STEPS = {
  arrive: { from: "to_pickup", to: "waiting", stamp: "arrived_at" },
  start: { from: "waiting", to: "on_trip", stamp: "started_at" },
  complete: { from: "on_trip", to: "completed", stamp: "ended_at" },
} as const satisfies Record<string, { from: TripStatus; to: TripStatus; stamp: keyof TripData }>;
export type DriverStep = keyof typeof DRIVER_STEPS;

export const declinedKeys = (data: TripData): string[] => data.declined_by.split(" ").filter(Boolean);
export const offerOpen = (data: TripData, now: number): boolean =>
  data.status === "searching" && data.driver_key !== "" && data.offer_expires_at > now;
