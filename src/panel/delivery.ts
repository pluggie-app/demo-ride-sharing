import * as z from "zod";
import { PluggieError } from "../server/gateway";
import { TABLES, collectionOf, type Books, type RowOf, type Table } from "./rows";

const Failure = z.object({ error: z.string(), code: z.string().optional() });
const Id = z.object({ id: z.string() });
/** A taken unique value comes back as a validation error; only its sentence tells it apart. */
const TAKEN = /already exists/;

/** The books over Pluggie's delivery API, with a Function's own short-lived token. */
export class DeliveryBooks implements Books {
  constructor(
    private readonly baseUrl: string,
    private readonly token: string,
    private readonly send: typeof fetch = fetch,
  ) {}

  async get<T extends Table>(table: T, id: string): Promise<RowOf<T> | null> {
    try {
      const { data } = z.object({ data: z.unknown() }).parse(await this.call("GET", `/${collectionOf(table)}/${encodeURIComponent(id)}`));
      return this.row(table, data);
    } catch (err) {
      if (err instanceof PluggieError && err.status === 404) return null;
      throw err;
    }
  }

  async find<T extends Table>(table: T, where: Readonly<Record<string, string>>, limit = 5): Promise<RowOf<T>[]> {
    const clauses = Object.entries(where).map(([field, value]) => ({ field, op: "eq", value }));
    const { data } = z.object({ data: z.array(z.unknown()) }).parse(await this.call("POST", `/${collectionOf(table)}/query`, { where: clauses, limit }));
    return data.map((row) => this.row(table, row));
  }

  async create(table: Table, data: Record<string, unknown>): Promise<string | null> {
    try {
      const answer = z.union([z.object({ data: Id }).transform((a) => a.data), Id]).parse(await this.call("POST", `/${collectionOf(table)}`, data));
      return answer.id;
    } catch (err) {
      if (err instanceof PluggieError && err.status < 500 && TAKEN.test(err.message)) return null;
      throw err;
    }
  }

  async change(table: Table, id: string, data: Record<string, unknown>): Promise<void> {
    await this.call("PATCH", `/${collectionOf(table)}/${encodeURIComponent(id)}`, data);
  }

  async remove(table: Table, id: string): Promise<void> {
    await this.call("DELETE", `/${collectionOf(table)}/${encodeURIComponent(id)}`);
  }

  private row<T extends Table>(table: T, raw: unknown): RowOf<T> {
    return z.intersection(TABLES[table], Id).parse(raw) as RowOf<T>;
  }

  private async call(method: string, path: string, body?: unknown): Promise<unknown> {
    const send = this.send;
    const res = await send(`${this.baseUrl}/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${this.token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    if (res.ok) return text === "" ? null : JSON.parse(text);
    const failure = Failure.safeParse(json(text));
    throw new PluggieError(`${method} ${path.split("/")[1]}`, res.status, failure.data?.code ?? "E_HTTP", failure.data?.error ?? text.slice(0, 200));
  }
}

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // An answer that is not JSON is quoted as it is.
    return null;
  }
}
