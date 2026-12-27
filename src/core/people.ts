import * as z from "zod";
import type { StaffRole } from "./support";
import { TIERS } from "../shared/fares";

const text = z.string().nullish().transform((v) => v ?? "");
const num = z.number().nullish().transform((v) => v ?? 0);

export const DriverStatus = z.enum(["none", "pending", "approved", "declined"]);
export type DriverStatus = z.infer<typeof DriverStatus>;
export const DOCUMENTS = ["licence", "insurance", "registration"] as const;
export type Document = (typeof DOCUMENTS)[number];
export const PayoutStatus = z.enum(["requested", "paid"]);

export const PersonData = z.object({
  person_key: z.string(),
  scope: z.string(),
  name: z.string(),
  is_staff: z.boolean().nullish().transform((v) => v ?? false),
  driver_status: DriverStatus,
  tier: z.enum(TIERS).nullish().transform((v) => v ?? "go"),
  car: text,
  plate: text,
  applied_at: num,
  online_until: num,
  lat: num,
  lng: num,
  seen_at: num,
  stars_total: num,
  stars_count: num,
  created_at: num,
  credit: num,
  suspended: z.boolean().nullish().transform((v) => v ?? false),
  suspend_notice: text,
  /** The checked documents, by name, with spaces between. */
  documents_ok: text,
  /** Set on a visit's own copy of a person from the sample history. */
  sample_id: text,
});
export type PersonData = z.infer<typeof PersonData>;
export interface Person {
  id: string;
  data: PersonData;
}

export const checkedOf = (p: PersonData): Document[] => DOCUMENTS.filter((d) => p.documents_ok.split(" ").includes(d));

export const PayoutData = z.object({
  payout_key: z.string(),
  scope: z.string(),
  driver_key: z.string(),
  driver_name: z.string(),
  amount: z.number(),
  status: PayoutStatus,
  requested_at: z.number(),
  paid_at: num,
});
export type PayoutData = z.infer<typeof PayoutData>;

export const MessageData = z.object({
  scope: z.string(),
  name: z.string(),
  email: z.string(),
  topic: z.string(),
  body: z.string(),
  done: z.boolean().nullish().transform((v) => v ?? false),
  sent_at: z.number(),
});
export type MessageData = z.infer<typeof MessageData>;

/** The scope of everything outside a demo visit. Each visit has its own. */
export const LIVE = "live";

/** Who is acting: decided by the server from the sealed session, never from the request. */
export interface Actor {
  key: string;
  scope: string;
  name: string;
}

/** A staff member of one visit. `since` is when the visit began, which fixes its sample history. */
export interface StaffActor extends Actor {
  role: StaffRole;
  since: number;
}
