import { describe, expect, it } from "vitest";
import * as z from "zod";
import { answer } from "../functions/staff-action";
import { ACTIONS } from "../src/panel/decide";
import { PANEL_COLLECTIONS } from "../src/panel/collections";
import { TABLES } from "../src/panel/rows";
import { seed, seedSize, seedTables } from "../src/panel/seed";
import { PluggieError } from "../src/server/gateway";
import { FakePluggie } from "./fake";

const ANCHOR = Date.UTC(2026, 11, 28, 6);
const Tool = z.object({ entries: z.array(z.object({ id: z.string(), data: z.record(z.string(), z.unknown()) })) });

/** Pluggie as a Function sees it: the delivery API over the same memory. */
class Company {
  readonly pluggie = new FakePluggie();
  now = ANCHOR;
  /** Refuses the calls it matches, as an outage would. */
  broken: (call: string) => boolean = () => false;
  readonly calls: string[] = [];

  static async open(): Promise<Company> {
    const company = new Company();
    await seed(company.pluggie, seedTables(ANCHOR));
    return company;
  }

  readonly fetch: typeof fetch = async (input, init) => {
    const path = new URL(String(input)).pathname.replace("/api/v1/", "");
    const method = init?.method ?? "GET";
    const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
    const call = `${method} ${path}`;
    this.calls.push(call);
    if (this.broken(call)) return Response.json({ error: "gone away" }, { status: 503 });
    try {
      return Response.json(await this.route(method, path, body));
    } catch (err) {
      if (err instanceof PluggieError) return Response.json({ error: err.message, code: err.code }, { status: err.code === "E_NOT_FOUND" ? 404 : err.status });
      throw err;
    }
  };

  private async route(method: string, path: string, body: unknown): Promise<unknown> {
    const parts = path.split("/");
    if (parts[0] === "_svc") return this.pluggie.svc(parts[1] ?? "", method, `/${parts.slice(2).join("/")}`, body, z.unknown());
    const [collection = "", id = ""] = parts;
    const flat = (row: { id: string; data: Record<string, unknown> }) => ({ id: row.id, ...row.data });
    if (id === "query") {
      const { entries } = await this.pluggie.mcp("query_entries", { collection, ...z.record(z.string(), z.unknown()).parse(body) }, Tool);
      return { data: entries.map(flat) };
    }
    if (method === "GET") return { data: flat(await this.pluggie.mcp("get_entry", { collection, id }, Tool.shape.entries.element)) };
    const tool = { POST: "create_entry", PATCH: "update_entry", DELETE: "delete_entry" }[method];
    return this.pluggie.mcp(tool ?? "", { collection, id, data: body ?? {} }, z.unknown());
  }

  rows(collection: string): Array<{ id: string; data: Record<string, unknown> }> {
    return [...(this.pluggie.rows.get(`ops_${collection}`) ?? [])].map(([id, data]) => ({ id, data }));
  }
  one(collection: string, holds: (d: Record<string, unknown>) => boolean): { id: string; data: Record<string, unknown> } {
    const row = this.rows(collection).find((r) => holds(r.data));
    if (!row) throw new Error(`no such row in ${collection}`);
    return row;
  }

  event(action: string, collection: string, id: string, input: Record<string, unknown> = {}, revision: string | number = 1) {
    const data = structuredClone(this.pluggie.rows.get(`ops_${collection}`)?.get(id) ?? {});
    return { event: "panel.action", action, collection: `ops_${collection}`, record: { id, identifier: "x", label: "x", data }, input, reason: "Checked", person: { id: "p1", email: "ada@example.com" }, panel: "operations", revision };
  }
  async send(event: unknown, headers: Record<string, string> = { "x-pluggie-event": "panel.action", "x-pluggie-delivery-id": "run-1" }): Promise<{ status: number; says: string }> {
    const request = new Request("https://fn.example/staff-action", { method: "POST", headers, body: JSON.stringify(event) });
    const res = await answer(request, { PLUGGIE_API_URL: "https://pluggie.example", PLUGGIE_FUNCTION_TOKEN: "t" }, this.fetch, () => this.now);
    const body = z.object({ message: z.string().optional(), error: z.string().optional() }).parse(await res.json());
    return { status: res.status, says: body.message ?? body.error ?? "" };
  }
  press(action: string, collection: string, id: string, input?: Record<string, unknown>, revision?: string | number) {
    return this.send(this.event(action, collection, id, input, revision));
  }
  refunded = (): number => [...this.pluggie.payments.values()].reduce((sum, p) => sum + p.amountRefunded, 0);
  balance = (name: string): number => this.pluggie.balances.get(`wayfare:demo:${name}`) ?? 0;
  /** Double entry: what one account gains another loses. */
  sound = (): boolean => [...this.pluggie.balances.values()].reduce((a, b) => a + b, 0) === 0;
}

const freshRide = (d: Record<string, unknown>): boolean => d["payment"] === "paid" && Number(d["fare"]) > 8 && d["driver_extra"] === 0;
const notice = "We are sorry about this ride.";

describe("the books", () => {
  it("fit the free plan and read back through the rules' own schemas", async () => {
    const tables = seedTables(ANCHOR);
    const names = PANEL_COLLECTIONS.map((c) => c.name);
    for (const c of PANEL_COLLECTIONS)
      for (const f of c.fields) if (f.type === "relation") expect(names.indexOf(f.targetCollection)).toBeLessThan(names.indexOf(c.name));
    for (const { collection, rows } of tables) {
      const fields = PANEL_COLLECTIONS.find((c) => c.name === `ops_${collection}`)?.fields ?? [];
      for (const { data, links = {} } of rows)
        for (const [name, value] of [...Object.entries(data), ...Object.entries(links)]) {
          const field = fields.find((f) => f.name === name);
          expect(field, `${collection}.${name}`).toBeDefined();
          if (field?.type === "enum") expect(field.options, `${collection}.${name}`).toContain(value);
        }
    }
    const company = await Company.open();
    for (const name of ["rides", "drivers", "disputes"] as const) for (const { data } of company.rows(name)) expect(TABLES[name].safeParse(data).error?.issues ?? [], `${name} ${String(data["reference"])}`).toEqual([]);
    expect(new Set(company.rows("disputes").map((d) => d.data["status"])).size).toBe(5);
  });

  it.each([0, 5, 11, 17, 23])("stay small and explain every refund, seeded %i hours later", (hours) => {
    const tables = seedTables(ANCHOR + hours * 60 * 60_000);
    expect(seedSize(tables)).toBeLessThan(300);
    const rows = (name: string) => tables.find((t) => t.collection === name)?.rows ?? [];
    const disputed = new Set(rows("disputes").map((d) => d.links?.["ride"]?.key));
    const paidBack = rows("rides").filter(({ data }) => Number(data["refunded"]) > 0 || Number(data["driver_extra"]) > 0);
    expect(paidBack.length).toBeGreaterThan(0);
    for (const { data } of paidBack) expect(disputed.has(String(data["reference"])), String(data["reference"])).toBe(true);
  });

  it("are seeded once, however often the seed runs", async () => {
    const company = await Company.open();
    const before = company.rows("rides").length;
    const again = await seed(company.pluggie, seedTables(ANCHOR));
    expect(Object.values(again)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(company.rows("rides")).toHaveLength(before);
  });
});

describe("the panel's actions", () => {
  it("only answer Pluggie's own panel call", async () => {
    const company = await Company.open();
    const ride = company.one("rides", freshRide);
    const event = company.event("refundAny", "rides", ride.id, { notice });
    expect((await company.send(event, {})).status).toBe(403);
    expect((await company.send({ ...event, action: "toString" })).status).toBe(409);
    expect((await company.send({ ...event, collection: "wf_trips" })).status).toBe(400);
    expect(company.calls.some((c) => c.includes("payments"))).toBe(false);
  });

  it("refund part of a ride, then the rest, and never more", async () => {
    const company = await Company.open();
    const { id, data } = company.one("rides", freshRide);
    const fare = Math.round(Number(data["fare"]) * 100);
    expect(await company.press("refundAny", "rides", id, { amount: 3.1, notice }, 1)).toMatchObject({ status: 200, says: expect.stringContaining("€3.10") });
    expect(company.one("rides", (d) => d["reference"] === data["reference"]).data).toMatchObject({ refunded: 3.1, payment: "part_refunded", notice });
    expect((await company.press("refundAny", "rides", id, { amount: 900, notice }, 2)).status).toBe(409);
    expect((await company.press("refundAny", "rides", id, { notice }, 3)).status).toBe(200);
    expect(company.refunded()).toBe(fare);
    expect((await company.press("refundAny", "rides", id, { notice }, 4)).status).toBe(409);
    expect(company.balance("refunds")).toBe(-fare);
    expect(company.sound()).toBe(true);
  });

  it("move money once when the same press arrives twice, together or later", async () => {
    const company = await Company.open();
    const { id } = company.one("rides", freshRide);
    const event = company.event("refundAny", "rides", id, { amount: 2, notice });
    const both = await Promise.all([company.send(event), company.send(event)]);
    expect(both.map((b) => b.status).sort()).toEqual([200, 409]);
    expect((await company.send(event)).status).toBe(200);
    expect(company.refunded()).toBe(200);
    expect((await company.send({ ...event, input: { amount: 4, notice } })).status).toBe(409);
    expect(company.refunded()).toBe(200);
  });

  it("refuse when the record is no longer what the person saw", async () => {
    const company = await Company.open();
    const { id } = company.one("rides", freshRide);
    const old = company.event("refundAny", "rides", id, { amount: 2, notice }, 1);
    await company.press("refundAny", "rides", id, { amount: 1, notice }, 1);
    expect((await company.send({ ...old, revision: 2 })).says).toContain("changed");
    expect(company.refunded()).toBe(100);
  });

  it.each(["POST _svc/ledger/postings", "PATCH ops_rides", "PATCH ops_staff_actions"])("finish a run that stopped at %s, without paying twice", async (step) => {
    const company = await Company.open();
    const { id, data } = company.one("rides", freshRide);
    const event = company.event("refundAny", "rides", id, { amount: 2, notice });
    let started = false;
    company.broken = (call) => {
      const hit = started && call.startsWith(step);
      if (call.startsWith("POST _svc/payments/refunds")) started = true;
      return hit;
    };
    expect((await company.send(event)).status).toBe(500);
    company.broken = () => false;
    expect((await company.press("refundAny", "rides", id, { amount: 2, notice }, 2)).says).toContain("Someone is working");
    company.now += 60_000;
    expect((await company.press("refundAny", "rides", id, { amount: 2, notice }, 2)).status).toBe(200);
    expect(company.refunded()).toBe(200);
    expect(company.one("rides", (d) => d["reference"] === data["reference"]).data["refunded"]).toBe(2);
    expect(company.sound()).toBe(true);
  });

  it("finish somebody else's half-way decision before taking a new one", async () => {
    const company = await Company.open();
    const { id } = company.one("rides", freshRide);
    company.broken = (call) => call.startsWith("PATCH ops_rides");
    expect((await company.press("refundAny", "rides", id, { amount: 2, notice })).status).toBe(500);
    company.broken = () => false;
    company.now += 60_000;
    expect((await company.press("refundAny", "rides", id, { amount: 1, notice }, 2)).says).toContain("It is finished now");
    expect(company.refunded()).toBe(200);
    expect((await company.press("refundAny", "rides", id, { amount: 1, notice }, 3)).status).toBe(200);
    expect(company.refunded()).toBe(300);
  });

  it("keep support to five euros on a ride, whichever way they come", async () => {
    const company = await Company.open();
    const { id } = company.one("rides", freshRide);
    expect((await company.press("refund", "rides", id, { amount: 3, notice }, 1)).status).toBe(200);
    expect((await company.press("refund", "rides", id, { amount: 3, notice }, 2)).says).toContain("€5");
    const dispute = company.one("disputes", (d) => d["status"] === "approval");
    const input = { outcome: "Refund the rider", amount: 6, answer: "We are sorry." };
    expect((await company.press("resolve", "disputes", dispute.id, input)).says).toContain("€5");
    expect((await company.press("resolveAny", "disputes", dispute.id, input)).status).toBe(200);
  });

  it("resolve a dispute with a refund, extra pay or no change, and tell the person", async () => {
    const company = await Company.open();
    const open = company.rows("disputes").filter((d) => d.data["status"] !== "resolved");
    const [first, second, third] = open.filter((d) => d.data["reason"] !== "lost_item");
    if (!first || !second || !third) throw new Error("too few open disputes");
    expect((await company.press("resolveAny", "disputes", first.id, { outcome: "No change", answer: "" })).status).toBe(409);
    expect((await company.press("resolveAny", "disputes", first.id, { outcome: "Refund the rider", amount: 2.5, answer: "Money back." })).status).toBe(200);
    expect((await company.press("resolveAny", "disputes", second.id, { outcome: "Pay the driver", amount: 4, answer: "Added." })).status).toBe(200);
    expect((await company.press("resolveAny", "disputes", third.id, { outcome: "No change", answer: "The price was right." })).status).toBe(200);
    const now = (id: string) => company.pluggie.rows.get("ops_disputes")?.get(id);
    expect(now(first.id)).toMatchObject({ status: "resolved", outcome: "refunded", refund: 2.5 });
    expect(now(second.id)).toMatchObject({ outcome: "driver_paid", driver_extra: 4 });
    expect(now(third.id)).toMatchObject({ outcome: "no_change", answer: "The price was right." });
    expect(company.rows("dispute_messages").filter((m) => m.data["author"] === "ada@example.com")).toHaveLength(3);
    expect((await company.press("resolveAny", "disputes", first.id, { outcome: "No change", answer: "Again" }, 9)).says).toContain("already resolved");
    expect(company.sound()).toBe(true);
  });

  it("approve a driver only with every paper, and suspend only one without a ride", async () => {
    const company = await Company.open();
    const pending = company.one("drivers", (d) => d["status"] === "pending");
    expect((await company.press("approve", "drivers", pending.id)).says).toContain("insurance");
    const papers = { licence_checked: true, insurance_checked: true, registration_checked: true };
    company.pluggie.rows.get("ops_drivers")?.set(pending.id, { ...pending.data, ...papers });
    expect((await company.press("approve", "drivers", pending.id, {}, 2)).status).toBe(200);
    expect((await company.press("suspend", "drivers", pending.id, { notice: "Papers ended." }, 3)).status).toBe(200);
    expect((await company.press("restore", "drivers", pending.id, {}, 4)).status).toBe(200);
    const busy = company.one("rides", (d) => d["status"] === "on_trip" || d["status"] === "to_pickup").data["driver"];
    expect((await company.press("suspend", "drivers", String(busy))).says).toContain("on a ride");
  });

  it("give a ride to another driver by plate, or cancel it", async () => {
    const company = await Company.open();
    const ride = company.one("rides", (d) => d["status"] === "to_pickup");
    const other = company.one("drivers", (d) => d["status"] === "approved" && d["tier"] === "xl" && company.rows("rides").every((r) => r.id !== ride.id || r.data["driver"] !== d["id"]));
    expect((await company.press("reassign", "rides", ride.id, { driver: "nobody" })).says).toContain("No approved driver");
    expect((await company.press("reassign", "rides", ride.id, { driver: String(other.data["plate"]).toLowerCase() }, 2)).status).toBe(200);
    expect(company.pluggie.rows.get("ops_rides")?.get(ride.id)).toMatchObject({ driver: other.id, status: "to_pickup" });
    expect((await company.press("cancelRide", "rides", ride.id, { notice: "The road is closed." }, 3)).status).toBe(200);
    expect((await company.press("cancelRide", "rides", ride.id, { notice: "Again" }, 4)).says).toContain("already over");
    const done = company.one("rides", (d) => d["status"] === "completed");
    expect((await company.press("reassign", "rides", done.id, { driver: "x1" })).status).toBe(409);
  });

  it("leave a record of who decided what, and no lock behind a refusal", async () => {
    const company = await Company.open();
    const before = company.rows("staff_actions").length;
    const { id } = company.one("rides", freshRide);
    await company.press("refundAny", "rides", id, { amount: 900, notice });
    expect(company.rows("staff_actions")).toHaveLength(before);
    await company.press("refundAny", "rides", id, { amount: 2, notice });
    expect(company.rows("staff_actions").at(-1)?.data).toMatchObject({ action: "refundAny", state: "done", person: "ada@example.com", reason: "Checked", amount: 2, ride: id });
    expect(Object.keys(ACTIONS)).toEqual(["rides", "disputes", "drivers"]);
  });
});
