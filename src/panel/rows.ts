import * as z from "zod";
import { TIERS } from "../shared/fares";

const text = z.string().nullish().transform((v) => v ?? "");
const num = z.number().nullish().transform((v) => v ?? 0);
const flag = z.boolean().nullish().transform((v) => v ?? false);
/** A relation reads as an id, or as the record when Pluggie resolved it. */
const link = z.union([z.string(), z.object({ id: z.string() }).transform((r) => r.id)]).nullish().transform((v) => v ?? "");
const Json = z.record(z.string(), z.unknown());

/** Euros as typed, to whole cents. */
export const cents = (euros: number): number => Math.round(euros * 100);
export const fromCents = (amount: number): number => amount / 100;

export const RideRow = z.object({
  reference: z.string(),
  status: z.enum(["searching", "to_pickup", "waiting", "on_trip", "completed", "cancelled", "unmatched"]),
  driver: link,
  tier: z.enum(TIERS),
  fare: num,
  payment: z.enum(["none", "paid", "part_refunded", "refunded", "failed"]),
  refunded: num,
  driver_extra: num,
  payment_id: text,
  source: z.enum(["sample", "live"]),
});
export const DriverRow = z.object({
  reference: z.string(),
  name: z.string(),
  status: z.enum(["pending", "approved", "suspended", "declined"]),
  plate: text,
  tier: z.enum(TIERS),
  licence_checked: flag,
  insurance_checked: flag,
  registration_checked: flag,
  source: z.enum(["sample", "live"]),
});
export const DisputeRow = z.object({
  reference: z.string(),
  status: z.enum(["open", "in_review", "waiting", "approval", "resolved"]),
  opened_by: z.enum(["rider", "driver"]),
  ride: link,
  source: z.enum(["sample", "live"]),
});

const Said = z.discriminatedUnion("is", [
  z.object({ is: z.literal("refunded"), amount: z.number(), ride: z.string() }),
  z.object({ is: z.literal("driver_paid"), amount: z.number(), ride: z.string() }),
  z.object({ is: z.literal("rejected"), dispute: z.string() }),
  z.object({ is: z.literal("cancelled"), ride: z.string() }),
  z.object({ is: z.literal("reassigned"), ride: z.string(), driver: z.string() }),
  z.object({ is: z.literal("driver"), name: z.string(), status: DriverRow.shape.status }),
]);
export type Said = z.infer<typeof Said>;

/** Everything an action will do, written down before the first step so that it can be finished later. */
export const Plan = z.object({
  /** Cents that go back to the rider and extra to the driver, on one ride. */
  money: z.object({ ride: z.string(), toRider: z.number().int(), toDriver: z.number().int(), reason: z.string() }).nullable(),
  writes: z.array(z.object({ table: z.enum(["rides", "drivers", "disputes"]), id: z.string(), data: Json })),
  message: z.object({ dispute: z.string(), author: z.string(), body: z.string(), source: z.enum(["sample", "live"]) }).nullable(),
  said: Said,
});
export type Plan = z.infer<typeof Plan>;

export const ClaimRow = z.object({
  action: z.string(),
  state: z.enum(["checking", "started", "done"]),
  at: z.string(),
  run_key: z.string(),
  lock: z.string(),
  target: text,
  input: Json.nullish().transform((v) => v ?? {}),
  plan: Plan.nullish().transform((v) => v ?? null),
});

export const TABLES = { rides: RideRow, drivers: DriverRow, disputes: DisputeRow, staff_actions: ClaimRow, dispute_messages: z.object({ message_key: text }) } as const;
export type Table = keyof typeof TABLES;
/** The name in Pluggie. The prefix keeps the books apart from the app's `wf_` rows and from anything older. */
export const collectionOf = <N extends string>(name: N): `ops_${N}` => `ops_${name}`;
export type RowOf<T extends Table> = z.infer<(typeof TABLES)[T]> & { id: string };
export type Ride = RowOf<"rides">;
export type Driver = RowOf<"drivers">;
export type Dispute = RowOf<"disputes">;
export type Claim = RowOf<"staff_actions">;

/** The company's records, however they are reached. */
export interface Books {
  get<T extends Table>(table: T, id: string): Promise<RowOf<T> | null>;
  find<T extends Table>(table: T, where: Readonly<Record<string, string>>, limit?: number): Promise<RowOf<T>[]>;
  /** Null when a unique value is already taken. */
  create(table: Table, data: Record<string, unknown>): Promise<string | null>;
  change(table: Table, id: string, data: Record<string, unknown>): Promise<void>;
  remove(table: Table, id: string): Promise<void>;
}
