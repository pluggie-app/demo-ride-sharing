export type ErrorCode =
  | "bad_request"
  | "no_visit"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "outside_area"
  | "too_close"
  | "card_declined"
  | "not_paid"
  | "over_refund"
  | "driver_short"
  | "money_waiting"
  | "same_value"
  | "suspended"
  | "documents_missing"
  | "over_limit"
  | "too_many"
  | "unavailable";

/** A refusal the core makes. The API adapter turns the code into a sentence and a status. */
export class RideError extends Error {
  constructor(
    readonly code: ErrorCode,
    detail: string = code,
  ) {
    super(detail);
  }
}
