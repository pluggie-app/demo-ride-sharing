export type ErrorCode =
  | "bad_request"
  | "not_signed_in"
  | "session_stale"
  | "wrong_credentials"
  | "email_taken"
  | "weak_password"
  | "locked"
  | "sign_up_closed"
  | "unconfirmed"
  | "auth_unavailable"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "outside_area"
  | "too_close"
  | "card_declined"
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
