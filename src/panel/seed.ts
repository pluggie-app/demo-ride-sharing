import * as z from "zod";
import { sampleFor, rideAt, DRIVER_COUNT, type Sample } from "../server/sample";
import type { Gateway } from "../server/gateway";
import { collectionOf, fromCents } from "./rows";

type Data = Record<string, unknown>;
/** Rows of one collection. `links` name another row by its key, because Pluggie gives out the ids. */
export interface SeedTable {
  collection: string;
  key: string;
  rows: Array<{ data: Data; links?: Record<string, { collection: string; key: string } | null> }>;
}

const SAMPLE = { source: "sample" };
const when = (ms: number): string | undefined => (ms > 0 ? new Date(ms).toISOString() : undefined);
const reference = (letter: string, id: string): string => `${letter}-${id.slice(-6).toUpperCase()}`;
const mark = (d: string, word: string): boolean => d.split(" ").includes(word);
const clean = (data: Data): Data => Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined && v !== ""));

const LIVE_NOW = 6;
/** The next rides, moved to just before the anchor so that some are still waiting for their car. */
function underWay(world: Sample, anchor: number): Sample["rides"] {
  return world.rides
    .filter((r) => r.data.requested_at > anchor && r.data.status !== "unmatched")
    .slice(0, LIVE_NOW)
    .map(({ id, data }, n) => {
      const back = data.requested_at - (anchor - (n * 75 + 10) * 1000);
      const moved = (at: number): number => (at > 0 ? at - back : 0);
      return { id, data: { ...data, requested_at: moved(data.requested_at), accepted_at: moved(data.accepted_at), arrived_at: moved(data.arrived_at), started_at: moved(data.started_at), ended_at: moved(data.ended_at) } };
    });
}

/** Every other dispute of each status, so that all of them are still there. */
function chosenDisputes(world: Sample): Sample["disputes"] {
  const seen = new Map<string, number>();
  return world.disputes.filter(({ data: { status } }) => {
    const n = seen.get(status) ?? 0;
    seen.set(status, n + 1);
    return n % 2 === 0;
  });
}

/**
 * The rides with a dispute and the rides under way, then finished rides of the same people over the week.
 * A ride whose dispute was left out stays out too, as its refund would have no reason.
 */
function chosenRides(world: Sample, disputes: Sample["disputes"], moving: Sample["rides"], anchor: number, count: number): Sample["rides"] {
  const begun = world.rides.filter((r) => r.data.requested_at <= anchor);
  const disputed = new Set(disputes.map((d) => d.data.ride_id));
  const must = begun.filter((r) => disputed.has(r.id) || r.data.ended_at > anchor);
  const cast = new Set(["", ...[...must, ...moving].flatMap((r) => [r.data.rider_key, r.data.driver_key])]);
  const dropped = new Set(world.disputes.map((d) => d.data.ride_id));
  const rest = begun.filter((r) => !must.includes(r) && !dropped.has(r.id) && cast.has(r.data.rider_key) && cast.has(r.data.driver_key));
  const step = rest.length / Math.max(1, count - must.length);
  const spread = Array.from({ length: Math.min(rest.length, Math.max(0, count - must.length)) }, (_, n) => rest[Math.floor(n * step)]).filter((r) => r !== undefined);
  return [...must, ...spread].sort((a, b) => a.data.requested_at - b.data.requested_at);
}

const DECISIONS = { refund: "refundAny", adjust_driver: "resolveAny", reject_dispute: "resolve", suspend: "suspend" } as const;
const decision = (kind: string): string | undefined => (Object.hasOwn(DECISIONS, kind) ? DECISIONS[kind as keyof typeof DECISIONS] : undefined);

/** Small enough that a free environment's 1,000 entries leave most of the room to visits. */
export const SAMPLE_RIDES = 90;

/** A week of a working company as rows for the staff panel, parents before children. */
export function seedTables(anchor: number, rideCount = SAMPLE_RIDES): SeedTable[] {
  const world = sampleFor(anchor);
  const disputes = chosenDisputes(world);
  const moving = underWay(world, anchor);
  const chosen = [...chosenRides(world, disputes, moving, anchor, rideCount - LIVE_NOW), ...moving];
  const riding = new Set(chosen.flatMap((r) => [r.data.rider_key, r.data.driver_key]));
  const cast = (p: Sample["people"][number]): boolean => riding.has(p.data.person_key) || p.data.suspended || p.data.driver_status === "pending";
  const drivers = world.people.slice(0, DRIVER_COUNT).filter(cast);
  const riders = world.people.slice(DRIVER_COUNT).filter(cast);
  const byKey = new Map(world.people.map((p) => [p.data.person_key, p]));
  const driverRef = (key: string) => {
    const p = byKey.get(key);
    return p ? { collection: "drivers", key: reference("D", p.id) } : null;
  };
  const riderRef = (key: string) => {
    const p = byKey.get(key);
    return p ? { collection: "riders", key: reference("P", p.id) } : null;
  };
  const rides = chosen.map((r) => ({ id: r.id, data: rideAt(r.data, anchor) }));
  const rideById = new Map(rides.map((r) => [r.id, r]));
  const about = new Set(["", ...disputes.map((d) => d.id)]);
  const paid = world.payouts.filter(({ data: p }) => drivers.some((d) => d.data.person_key === p.driver_key));
  const actions = world.actions.filter(({ data: a }) => a.state === "done" && about.has(a.dispute_id) && (a.ride_id === "" || rideById.has(a.ride_id)));
  const rideRef = (id: string) => (rideById.has(id) ? { collection: "rides", key: reference("R", id) } : null);

  return [
    {
      collection: "riders",
      key: "reference",
      rows: riders.map(({ id, data: p }) => ({
        data: clean({ ...SAMPLE, name: p.name, reference: reference("P", id), status: p.suspended ? "suspended" : "active", notice: p.suspend_notice, rides: rides.filter((r) => r.data.rider_key === p.person_key).length, credit: fromCents(p.credit), joined_at: when(p.created_at) }),
      })),
    },
    {
      collection: "drivers",
      key: "reference",
      rows: drivers.map(({ id, data: p }) => ({
        data: clean({
          ...SAMPLE,
          name: p.name,
          reference: reference("D", id),
          status: p.suspended ? "suspended" : p.driver_status,
          car: p.car,
          plate: p.plate,
          tier: p.tier,
          licence_checked: mark(p.documents_ok, "licence"),
          insurance_checked: mark(p.documents_ok, "insurance"),
          registration_checked: mark(p.documents_ok, "registration"),
          rating: p.stars_count > 0 ? Math.round((p.stars_total / p.stars_count) * 10) / 10 : undefined,
          rides: p.stars_count,
          notice: p.suspend_notice,
          applied_at: when(p.applied_at),
        }),
      })),
    },
    {
      collection: "rides",
      key: "reference",
      rows: rides.map(({ id, data: r }) => ({
        data: clean({
          ...SAMPLE,
          reference: reference("R", id),
          status: r.status,
          from: r.from_label,
          to: r.to_label,
          tier: r.tier,
          fare: fromCents(r.fare),
          payment: r.refunded >= r.fare ? "refunded" : r.refunded > 0 ? "part_refunded" : r.payment_status,
          refunded: fromCents(r.refunded),
          driver_extra: fromCents(r.adjustment),
          notice: r.refund_notice,
          distance_km: Math.round(r.distance_m / 100) / 10,
          minutes: Math.round(r.duration_s / 60),
          stars: r.stars || undefined,
          comment: r.comment,
          requested_at: when(r.requested_at),
          started_at: when(r.started_at),
          ended_at: when(r.ended_at),
        }),
        links: { rider: riderRef(r.rider_key), driver: driverRef(r.driver_key) },
      })),
    },
    {
      collection: "disputes",
      key: "reference",
      rows: disputes.map(({ id, data: d }) => {
        const ride = rideById.get(d.ride_id);
        const closed = d.closed_at > 0;
        return {
          data: clean({
            ...SAMPLE,
            reference: reference("C", id),
            status: closed ? "resolved" : d.status,
            priority: d.priority,
            owner: d.owner,
            due_at: when(d.due_at),
            reason: d.reason,
            opened_by: d.opened_by,
            summary: d.summary,
            outcome: d.status === "refunded" ? "refunded" : d.status === "adjusted" ? "driver_paid" : closed ? "no_change" : "none",
            refund: fromCents(d.refund),
            driver_extra: fromCents(d.adjustment),
            answer: d.answer,
            opened_at: when(d.opened_at),
            closed_at: when(d.closed_at),
          }),
          links: { ride: rideRef(d.ride_id), rider: riderRef(ride?.data.rider_key ?? ""), driver: driverRef(ride?.data.driver_key ?? "") },
        };
      }),
    },
    {
      collection: "dispute_messages",
      key: "message_key",
      rows: actions
        .filter(({ data: a }) => a.dispute_id !== "" && a.notice !== "")
        .map(({ id, data: a }) => ({
          data: clean({ ...SAMPLE, message_key: `sample:${id}`, sent_by: a.actor_role === "rider" || a.actor_role === "driver" ? a.actor_role : "staff", author: a.actor_name, body: a.notice, sent_at: when(a.at) }),
          links: { dispute: { collection: "disputes", key: reference("C", a.dispute_id) } },
        })),
    },
    {
      collection: "payouts",
      key: "reference",
      rows: paid.map(({ id, data: p }) => ({
        data: clean({ ...SAMPLE, reference: reference("O", id), amount: fromCents(p.amount), status: p.status, requested_at: when(p.requested_at), paid_at: when(p.paid_at) }),
        links: { driver: driverRef(p.driver_key) },
      })),
    },
    {
      collection: "staff_actions",
      key: "run_key",
      rows: actions
        .filter(({ data: a }) => decision(a.kind) !== undefined && !(a.kind === "suspend" && !drivers.some((p) => p.id === a.target_id)))
        .map(({ id, data: a }) => {
          const target = drivers.find((p) => p.id === a.target_id);
          return {
            data: clean({
              ...SAMPLE,
              run_key: `sample:${id}`,
              lock: `done:sample:${id}`,
              about: a.ride_id ? reference("R", a.ride_id) : a.target_label,
              action: a.kind === "refund" && a.amount <= 500 ? "refund" : decision(a.kind),
              state: "done",
              person: a.decided_by || a.actor_name,
              reason: a.reason,
              amount: a.amount + a.driver_amount > 0 ? fromCents(a.amount + a.driver_amount) : undefined,
              at: when(a.at),
              done_at: when(a.decided_at || a.at),
            }),
            links: { ride: rideRef(a.ride_id), dispute: a.dispute_id ? { collection: "disputes", key: reference("C", a.dispute_id) } : null, driver: target ? { collection: "drivers", key: reference("D", target.id) } : null },
          };
        }),
    },
  ];
}

export const seedSize = (tables: readonly SeedTable[]): number => tables.reduce((sum, t) => sum + t.rows.length, 0);

const Found = z.object({ entries: z.array(z.object({ id: z.string(), data: z.record(z.string(), z.unknown()) })) });
const Bulk = z.object({ results: z.array(z.object({ ok: z.boolean(), error: z.string().optional() })) });
const PAGE = 500;

/** The sample rows Pluggie already holds in a collection, as key to id. */
async function held(pluggie: Gateway, { collection: table, key }: SeedTable): Promise<Map<string, string>> {
  const collection = collectionOf(table);
  const { entries } = await pluggie.mcp("query_entries", { collection, where: [{ field: "source", op: "eq", value: "sample" }], limit: PAGE }, Found);
  if (entries.length === PAGE) throw new Error(`${collection} holds more sample rows than one page`);
  return new Map(entries.map((e) => [String(e.data[key]), e.id]));
}

/** Writes the rows that are not there yet, so a run that stopped can be started again. */
export async function seed(pluggie: Gateway, tables: readonly SeedTable[]): Promise<Record<string, number>> {
  const ids = new Map<string, Map<string, string>>();
  const made: Record<string, number> = {};
  for (const table of tables) {
    const there = await held(pluggie, table);
    const missing = table.rows.filter((r) => !there.has(String(r.data[table.key])));
    const entries = missing.map(({ data, links = {} }) => {
      const linked: Data = {};
      for (const [field, to] of Object.entries(links)) {
        if (!to) continue;
        const id = ids.get(to.collection)?.get(to.key);
        if (id === undefined) throw new Error(`${table.collection}.${field}: no ${to.collection} row ${to.key}`);
        linked[field] = id;
      }
      return { ...data, ...linked };
    });
    if (entries.length > 0) {
      const { results } = await pluggie.mcp("bulk_create_entries", { collection: collectionOf(table.collection), entries }, Bulk);
      const failed = results.find((r) => !r.ok);
      if (failed) throw new Error(`${table.collection}: ${failed.error ?? "a row was refused"}`);
    }
    made[table.collection] = entries.length;
    ids.set(table.collection, entries.length > 0 ? await held(pluggie, table) : there);
  }
  return made;
}
