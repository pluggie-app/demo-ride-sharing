import * as z from "zod";
import { PluggieError, type Gateway } from "./gateway";

export interface Row<T> {
  id: string;
  data: T;
}
export interface Where {
  field: string;
  op: "eq" | "ne" | "startsWith" | "in" | "gt" | "gte" | "lt" | "lte";
  value: string | number | boolean | readonly string[];
}
export interface Find {
  where: Where[];
  orderBy?: { field: string; dir: "asc" | "desc" };
  limit?: number;
}

const Id = z.object({ id: z.string() });
const Scopes = z.object({ entries: z.array(z.object({ id: z.string(), data: z.object({ scope: z.string() }) })) });

/** One Content collection with its rows parsed on the way in. */
export class Collection<S extends z.ZodType<object>> {
  private readonly row;
  private readonly page;
  constructor(
    private readonly gateway: Gateway,
    readonly name: string,
    private readonly schema: S,
  ) {
    this.row = z.object({ id: z.string(), data: schema });
    this.page = z.object({ entries: z.array(this.row) });
  }

  async find(q: Find): Promise<Row<z.infer<S>>[]> {
    const { entries } = await this.gateway.mcp("query_entries", { collection: this.name, limit: 50, ...q }, this.page);
    return entries as Row<z.infer<S>>[];
  }

  async first(where: Where[]): Promise<Row<z.infer<S>> | null> {
    return (await this.find({ where, limit: 1 }))[0] ?? null;
  }

  async get(id: string): Promise<Row<z.infer<S>> | null> {
    try {
      return (await this.gateway.mcp("get_entry", { collection: this.name, id }, this.row)) as Row<z.infer<S>>;
    } catch (err) {
      if (err instanceof PluggieError && err.code === "E_NOT_FOUND") return null;
      throw err;
    }
  }

  /** Null when a row with the same unique key is already there. */
  async create(data: z.input<S>): Promise<Row<z.infer<S>> | null> {
    try {
      const { id } = await this.gateway.mcp("create_entry", { collection: this.name, data }, Id);
      return { id, data: this.schema.parse(data) };
    } catch (err) {
      if (err instanceof PluggieError && err.code === "E_VALIDATION" && err.message.includes("already exists")) return null;
      throw err;
    }
  }

  async patch(id: string, data: Partial<z.input<S>>): Promise<void> {
    await this.gateway.mcp("update_entry", { collection: this.name, id, data }, z.unknown());
  }

  /** Writes only while the conditions still hold; false when somebody else got there first. */
  async patchIf(id: string, where: Where[], data: Partial<z.input<S>>): Promise<boolean> {
    try {
      await this.gateway.mcp("update_entry_if", { collection: this.name, id, if: where, data }, z.unknown());
      return true;
    } catch (err) {
      if (err instanceof PluggieError && err.code === "E_CONFLICT") return false;
      throw err;
    }
  }

  /** Whose rows these are, for the scopes that begin with `prefix`: one page, as large as Pluggie gives. */
  async scopes(prefix: string): Promise<{ id: string; scope: string }[]> {
    const where: Where[] = [{ field: "scope", op: "startsWith", value: prefix }];
    const { entries } = await this.gateway.mcp("query_entries", { collection: this.name, where, select: ["scope"], limit: 500 }, Scopes);
    return entries.map(({ id, data }) => ({ id, scope: data.scope }));
  }
}
