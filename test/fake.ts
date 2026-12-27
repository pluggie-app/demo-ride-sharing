import { randomUUID } from "node:crypto";
import { z } from "zod";
import { RideError } from "../src/core/errors";
import type { Accounts, Identity, SignedIn } from "../src/server/accounts";
import { PluggieError, type Gateway } from "../src/server/gateway";
import { metresBetween } from "../src/shared/geo";
import { PLACES } from "../src/shared/places";

type Data = Record<string, unknown>;
interface Clause {
  field: string;
  op: string;
  value: unknown;
}

const UNIQUE = new Set(["request_key", "person_key", "payout_key"]);
const OPS: Record<string, (have: unknown, want: unknown) => boolean> = {
  eq: (a, b) => a === b,
  ne: (a, b) => a !== undefined && a !== b,
  in: (a, b) => (b as unknown[]).includes(a),
  gt: (a, b) => Number(a) > Number(b),
  gte: (a, b) => Number(a) >= Number(b),
  lt: (a, b) => Number(a) < Number(b),
  lte: (a, b) => Number(a) <= Number(b),
};

const Point = z.object({ lat: z.number(), lng: z.number() });
const Args = z.object({
  collection: z.string(),
  id: z.string().default(""),
  data: z.record(z.string(), z.unknown()).default({}),
  where: z.array(z.custom<Clause>()).default([]),
  if: z.array(z.custom<Clause>()).default([]),
  orderBy: z.object({ field: z.string(), dir: z.enum(["asc", "desc"]) }).optional(),
  limit: z.number().default(100),
});
const Posting = z.object({ idempotencyKey: z.string(), entries: z.array(z.object({ account: z.string(), amount: z.number() })) });

/** Pluggie in memory: the same tools and routes, answering the way the real ones do. */
export class FakePluggie implements Gateway {
  readonly rows = new Map<string, Map<string, Data>>();
  readonly balances = new Map<string, number>();
  readonly posted = new Set<string>();
  readonly charged = new Map<string, string>();
  constructor(private readonly wait: () => Promise<void> = () => Promise.resolve()) {
    for (const side of ["live", "demo"])
      for (const name of ["cash", "platform", "paid-out", "simulated-driver"]) this.balances.set(`wayfare:${side}:${name}`, 0);
  }

  async mcp<S extends z.ZodType>(tool: string, args: Record<string, unknown>, schema: S): Promise<z.infer<S>> {
    await this.wait();
    return schema.parse(structuredClone(this.tool(tool, Args.parse(args))));
  }

  private tool(tool: string, a: z.infer<typeof Args>): unknown {
    const rows = this.rows.get(a.collection) ?? new Map<string, Data>();
    this.rows.set(a.collection, rows);
    const holds = (row: Data, where: Clause[]): boolean => where.every((c) => OPS[c.op]?.(row[c.field], c.value) ?? false);
    const need = (): Data => {
      const row = rows.get(a.id);
      if (!row) throw new PluggieError(tool, 422, "E_NOT_FOUND", "no such entry");
      return row;
    };
    switch (tool) {
      case "query_entries": {
        const by = a.orderBy;
        const found = [...rows].filter(([, d]) => holds(d, a.where)).map(([id, data]) => ({ id, data }));
        if (by) found.sort((x, y) => (Number(x.data[by.field]) - Number(y.data[by.field])) * (by.dir === "asc" ? 1 : -1));
        return { entries: found.slice(0, a.limit) };
      }
      case "get_entry":
        return { id: a.id, data: need() };
      case "create_entry": {
        for (const [field, value] of Object.entries(a.data))
          if (UNIQUE.has(field) && [...rows.values()].some((r) => r[field] === value))
            throw new PluggieError(tool, 422, "E_VALIDATION", `${field}: value already exists`);
        const id = randomUUID();
        rows.set(id, { ...a.data });
        return { id };
      }
      case "update_entry":
        rows.set(a.id, { ...need(), ...a.data });
        return { id: a.id };
      case "update_entry_if":
        if (!holds(need(), a.if)) throw new PluggieError(tool, 422, "E_CONFLICT", "re-read and retry");
        rows.set(a.id, { ...need(), ...a.data });
        return { id: a.id };
      case "delete_entry":
        rows.delete(a.id);
        return { deleted: a.id };
      default:
        throw new Error(`the fake has no tool ${tool}`);
    }
  }

  async svc<S extends z.ZodType>(service: string, method: string, path: string, body: unknown, schema: S): Promise<z.infer<S>> {
    await this.wait();
    return schema.parse(this.route(`${method} /${service}${path}`, body));
  }

  private route(call: string, body: unknown): unknown {
    if (call === "POST /geo/route") {
      const { from, to } = z.object({ from: Point, to: Point }).parse(body);
      const distanceM = metresBetween(from, to) * 1.5;
      return { distanceM, durationS: distanceM / 6 };
    }
    if (call === "POST /geo/geocode") {
      const { query } = z.object({ query: z.string() }).parse(body);
      const hits = PLACES.filter((p) => p.name.toLowerCase().includes(query.toLowerCase()));
      return { candidates: hits.map((p) => ({ location: { lat: p.lat, lng: p.lng }, address: {}, label: `${p.name}, ${p.area}, Monaco` })) };
    }
    if (call === "POST /geo/reverse") {
      const { at } = z.object({ at: Point }).parse(body);
      const near = [...PLACES].sort((a, b) => metresBetween(a, at) - metresBetween(b, at))[0];
      return { candidate: near ? { location: at, address: {}, label: `Near ${near.name}, ${near.area}, Monaco` } : null };
    }
    if (call === "POST /payments/payments") {
      const p = z.object({ idempotencyKey: z.string(), method: z.string() }).parse(body);
      if (p.method === "fake:decline") throw new PluggieError(call, 402, "E_PAYMENT_DECLINED", "card declined");
      const id = this.charged.get(p.idempotencyKey) ?? randomUUID();
      this.charged.set(p.idempotencyKey, id);
      return { payment: { id, status: "succeeded" } };
    }
    if (call === "POST /ledger/accounts") {
      const { key } = z.object({ key: z.string() }).parse(body);
      this.balances.set(key, this.balances.get(key) ?? 0);
      return {};
    }
    if (call === "POST /ledger/postings") {
      const p = Posting.parse(body);
      if (p.entries.reduce((s, e) => s + e.amount, 0) !== 0) throw new PluggieError(call, 422, "E_VALIDATION", "unbalanced");
      if (this.posted.has(p.idempotencyKey)) return {};
      for (const e of p.entries) {
        const have = this.balances.get(e.account);
        if (have === undefined) throw new PluggieError(call, 404, "E_NOT_FOUND", e.account);
        if (have + e.amount < 0 && !e.account.endsWith(":cash")) throw new PluggieError(call, 422, "E_LEDGER_INSUFFICIENT", e.account);
      }
      for (const e of p.entries) this.balances.set(e.account, (this.balances.get(e.account) ?? 0) + e.amount);
      this.posted.add(p.idempotencyKey);
      return {};
    }
    const balance = /^GET \/ledger\/accounts\/(.+)\/balance$/.exec(call);
    if (balance?.[1]) {
      const posted = this.balances.get(decodeURIComponent(balance[1]));
      if (posted === undefined) throw new PluggieError(call, 404, "E_NOT_FOUND", "no account");
      return { posted };
    }
    throw new Error(`the fake has no route ${call}`);
  }
}

/** Pluggie Auth in memory. Passwords live as long as the test. */
export class FakeAccounts implements Accounts {
  private readonly users = new Map<string, Identity & { password: string }>();
  private readonly access = new Map<string, Identity>();
  private readonly refreshes = new Map<string, Identity>();
  constructor(private readonly now: () => number = Date.now) {}

  open(): Promise<boolean> {
    return Promise.resolve(true);
  }

  private grant({ id, email, name }: Identity): SignedIn {
    const identity = { id, email, name };
    const tokens = { accessToken: randomUUID(), refreshToken: randomUUID(), accessUntil: this.now() + 600_000 };
    this.access.set(tokens.accessToken, identity);
    this.refreshes.set(tokens.refreshToken, identity);
    return { identity, tokens };
  }
  async signUp(email: string, password: string, name: string): Promise<SignedIn> {
    if (this.users.has(email)) throw new RideError("email_taken");
    const user = { id: randomUUID(), email, name, password };
    this.users.set(email, user);
    return this.grant(user);
  }
  async signIn(email: string, password: string): Promise<SignedIn> {
    const user = this.users.get(email);
    if (!user || user.password !== password) throw new RideError("wrong_credentials");
    return this.grant(user);
  }
  async refresh(refreshToken: string): Promise<SignedIn> {
    const who = this.refreshes.get(refreshToken);
    if (!who) throw new RideError("not_signed_in");
    this.refreshes.delete(refreshToken);
    return this.grant(who);
  }
  async signOut(refreshToken: string): Promise<void> {
    this.refreshes.delete(refreshToken);
  }
  async verify(accessToken: string): Promise<Identity | null> {
    return this.access.get(accessToken) ?? null;
  }
}
