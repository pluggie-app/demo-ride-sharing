import { createRemoteJWKSet, customFetch, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import * as z from "zod";
import { RideError, type ErrorCode } from "../core/errors";

export interface Identity {
  id: string;
  email: string;
  name: string;
}
export interface Tokens {
  accessToken: string;
  accessUntil: number;
  refreshToken: string;
}
export interface SignedIn {
  identity: Identity;
  tokens: Tokens;
}

/** Wayfare's accounts. Pluggie Auth holds the passwords; Wayfare never sees one stored. */
export interface Accounts {
  /** Whether Pluggie Auth is on for this environment. */
  open(): Promise<boolean>;
  signUp(email: string, password: string, name: string): Promise<SignedIn>;
  signIn(email: string, password: string): Promise<SignedIn>;
  refresh(refreshToken: string): Promise<SignedIn>;
  signOut(refreshToken: string): Promise<void>;
  /** Null when the token is expired or not ours. */
  verify(accessToken: string): Promise<Identity | null>;
}

const text = z.string().nullish().transform((v) => v ?? "");
const Answer = z.object({
  status: z.literal("signed_in"),
  accessToken: z.string(),
  expiresIn: z.number(),
  refreshToken: z.string(),
  user: z.object({ id: z.string(), email: text, name: text }),
});
const Waiting = z.object({ status: z.literal("verification_sent") });
const Refusal = z.object({ error: z.string(), code: z.string().optional() });
const Claims = z.object({ sub: z.string(), email: text, name: text });

const REFUSED: Record<string, ErrorCode> = {
  E_AUTH_INVALID_CREDENTIALS: "wrong_credentials",
  E_AUTH_LOCKED: "locked",
  E_AUTH_RATE_LIMITED: "locked",
  E_AUTH_SIGN_UP_CLOSED: "sign_up_closed",
  E_AUTH_EMAIL_NOT_VERIFIED: "unconfirmed",
  E_AUTH_EMAIL_TAKEN: "email_taken",
  E_AUTH_WEAK_PASSWORD: "weak_password",
  E_AUTH_SESSION_INVALID: "not_signed_in",
  E_AUTH_USER_DISABLED: "forbidden",
  E_AUTH_INVALID_INPUT: "bad_request",
};

const identityOf = (u: Identity): Identity => ({ ...u, name: u.name || (u.email.split("@")[0] ?? "") });

export function pluggieAccounts(baseUrl: string, environmentId: string, fetchFn: typeof fetch = (i, o) => fetch(i, o)): Accounts {
  const issuer = `${baseUrl.replace(/\/+$/, "")}/api/v1/_svc/auth/id/${environmentId}`;
  let keys: JWTVerifyGetKey | undefined;

  const post = async (path: string, body: unknown): Promise<unknown> => {
    const res = await fetchFn(`${issuer}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status === 204) return null;
    const answer: unknown = await res.json().catch(() => null);
    if (res.ok) return answer;
    const refusal = Refusal.safeParse(answer);
    if (!refusal.success) throw new RideError("auth_unavailable", `auth answered ${res.status}`);
    throw new RideError(REFUSED[refusal.data.code ?? ""] ?? "auth_unavailable", refusal.data.error);
  };
  const session = async (path: string, body: unknown): Promise<SignedIn> => {
    const answer = await post(path, body);
    if (Waiting.safeParse(answer).success) throw new RideError("unconfirmed");
    const a = Answer.parse(answer);
    return {
      identity: identityOf(a.user),
      tokens: { accessToken: a.accessToken, accessUntil: Date.now() + a.expiresIn * 1000, refreshToken: a.refreshToken },
    };
  };

  return {
    open: async () => (await fetchFn(`${issuer}/.well-known/jwks.json`)).ok,
    signUp: (email, password, name) => session("/sign-up", { email, password, name }),
    signIn: (email, password) => session("/sign-in", { email, password }),
    refresh: (refreshToken) => session("/refresh", { refreshToken }),
    async signOut(refreshToken) {
      await post("/sign-out", { refreshToken });
    },
    async verify(accessToken) {
      keys ??= createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`), { [customFetch]: fetchFn });
      try {
        const { payload } = await jwtVerify(accessToken, keys, { issuer, algorithms: ["EdDSA"] });
        return identityOf({ ...Claims.parse(payload), id: Claims.parse(payload).sub });
      } catch (err) {
        if (err instanceof errors.JWKSTimeout) throw new RideError("auth_unavailable");
        if (err instanceof errors.JOSEError) return null;
        throw err;
      }
    },
  };
}
