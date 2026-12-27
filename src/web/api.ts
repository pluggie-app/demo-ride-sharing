import type { z } from "zod";
import * as Api from "../shared/api";

/** A failure the person can read. The server writes the sentence. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function once<S extends z.ZodType>(method: string, path: string, schema: S, body?: unknown): Promise<z.infer<S>> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ApiError("offline", "We cannot reach Wayfare. Check your connection and try again.");
  }
  const answer: unknown = await res.json().catch(() => null);
  if (res.ok) return schema.parse(answer);
  const failure = Api.Failure.safeParse(answer);
  if (failure.success) throw new ApiError(failure.data.error.code, failure.data.error.message);
  throw new ApiError("unavailable", "Wayfare is not answering right now. Try again in a moment.");
}

/** One tab refreshes at a time, because each refresh retires the token before it. */
const refresh = (): Promise<unknown> => navigator.locks.request("wayfare-refresh", () => once("POST", "/refresh", Api.Done, {}));

async function call<S extends z.ZodType>(method: string, path: string, schema: S, body?: unknown): Promise<z.infer<S>> {
  try {
    return await once(method, path, schema, body);
  } catch (err) {
    if (!(err instanceof ApiError) || err.code !== "session_stale") throw err;
    await refresh();
    return once(method, path, schema, body);
  }
}

export const get = <S extends z.ZodType>(path: string, schema: S): Promise<z.infer<S>> => call("GET", path, schema);
export const post = <S extends z.ZodType>(path: string, schema: S, body: unknown = {}): Promise<z.infer<S>> => call("POST", path, schema, body);

export const sentence = (err: unknown): string => {
  if (err instanceof ApiError) return err.message;
  console.error(err);
  return "Something went wrong on this page. Reload it and try again.";
};
