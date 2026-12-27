import { RideError } from "../core/errors";
import { LIVE, MessageData, PayoutData, PersonData, type StaffActor } from "../core/people";
import { ActionData, DisputeData } from "../core/support";
import { TripData, advance } from "../core/trip";
import type { Gateway } from "./gateway";
import { isSampleId, rideAt, sampleFor, type Sample } from "./sample";
import { Collection, type Row, type Where } from "./store";

export const eq = (field: string, value: string | number | boolean): Where => ({ field, op: "eq", value });

/** A row as staff see it. Its id never changes; `row` is null while it is still an unchanged sample. */
export interface Held<T> {
  id: string;
  row: string | null;
  data: T;
}

const sampleKey = (scope: string, id: string): string => `${scope}:s:${id}`;
const sampleOf = (key: string): string => /:s:([0-9a-f-]{36})$/.exec(key)?.[1] ?? "";

type Shared = "rides" | "people" | "disputes" | "actions" | "payouts";
type DataOf = { rides: TripData; people: PersonData; disputes: DisputeData; actions: ActionData; payouts: PayoutData };
const KEY = { rides: "request_key", people: "person_key", disputes: "dispute_key", actions: "action_key", payouts: "payout_key" } as const satisfies Record<Shared, string>;
const NEWEST = { rides: "requested_at", people: "created_at", disputes: "opened_at", actions: "at", payouts: "requested_at" } as const satisfies Record<Shared, string>;

/**
 * The rows a visit can see: its own, laid over the shared sample history. A sample becomes a row of
 * the visit the first time somebody changes it, under a key that lets only one copy exist.
 */
export class Records {
  readonly rides: Collection<typeof TripData>;
  readonly people: Collection<typeof PersonData>;
  readonly payouts: Collection<typeof PayoutData>;
  readonly messages: Collection<typeof MessageData>;
  readonly disputes: Collection<typeof DisputeData>;
  readonly actions: Collection<typeof ActionData>;

  constructor(gateway: Gateway) {
    this.rides = new Collection(gateway, "wf_trips", TripData);
    this.people = new Collection(gateway, "wf_people", PersonData);
    this.payouts = new Collection(gateway, "wf_payouts", PayoutData);
    this.messages = new Collection(gateway, "wf_messages", MessageData);
    this.disputes = new Collection(gateway, "wf_disputes", DisputeData);
    this.actions = new Collection(gateway, "wf_actions", ActionData);
  }

  /** Removes what demo visits left behind. A run stops at forty rows, as a free Worker may only make so many calls. */
  async sweep(before: number): Promise<{ removed: number; left: number }> {
    const old = await Promise.all(
      ([["rides", "requested_at"], ["people", "created_at"], ["payouts", "requested_at"], ["messages", "sent_at"], ["disputes", "opened_at"], ["actions", "at"]] as const).map(async ([kind, stamp]) => {
        const store: Collection<never> = this[kind] as unknown as Collection<never>;
        const rows = await store.find({ where: [{ field: "scope", op: "ne", value: LIVE }, { field: stamp, op: "lt", value: before }], limit: 40 });
        return rows.map((r) => () => store.remove(r.id));
      }),
    );
    const removals = old.flat().slice(0, 40);
    await Promise.all(removals.map((remove) => remove()));
    const counts = await Promise.all([this.rides, this.people, this.payouts, this.messages, this.disputes, this.actions].map((c) => c.count()));
    return { removed: removals.length, left: counts.reduce((sum, n) => sum + n, 0) };
  }

  private store<K extends Shared>(kind: K): Collection<never> {
    return this[kind] as unknown as Collection<never>;
  }

  private sample<K extends Shared>(actor: StaffActor, kind: K): Row<DataOf[K]>[] {
    return (sampleFor(actor.since) satisfies Sample)[kind] as unknown as Row<DataOf[K]>[];
  }

  private hold<K extends Shared>(kind: K, row: Row<DataOf[K]>): Held<DataOf[K]> {
    const id = sampleOf((row.data as unknown as Record<string, string>)[KEY[kind]] ?? "");
    return { id: id === "" ? row.id : id, row: row.id, data: row.data };
  }

  /** A sample as it was before the visit changed it. */
  original<K extends Shared>(actor: StaffActor, kind: K, id: string): DataOf[K] | null {
    return this.sample(actor, kind).find((s) => s.id === id)?.data ?? null;
  }

  /** Everything of one kind, newest first. `only` narrows both the visit's rows and the samples, so it must be a field that never changes. */
  async all<K extends Shared>(actor: StaffActor, kind: K, only: { field: keyof DataOf[K] & string; value: string } | null = null): Promise<Held<DataOf[K]>[]> {
    const where = [eq("scope", actor.scope), ...(only ? [eq(only.field, only.value)] : [])];
    const rows = (await this.store(kind).find({ where, orderBy: { field: NEWEST[kind], dir: "desc" }, limit: 300 })) as unknown as Row<DataOf[K]>[];
    const own = rows.map((r) => this.hold(kind, r));
    const changed = new Set(own.map((h) => h.id));
    const samples = this.sample(actor, kind).filter((s) => !changed.has(s.id) && (!only || s.data[only.field] === only.value));
    const at = (h: Held<DataOf[K]>): number => (h.data as unknown as Record<string, number>)[NEWEST[kind]] ?? 0;
    return [...own, ...samples.map((s) => ({ id: s.id, row: null, data: s.data }))].sort((a, b) => at(b) - at(a));
  }

  async one<K extends Shared>(actor: StaffActor, kind: K, id: string): Promise<Held<DataOf[K]>> {
    const store = this.store(kind);
    if (isSampleId(id)) {
      const mine = (await store.first([eq(KEY[kind], sampleKey(actor.scope, id))])) as Row<DataOf[K]> | null;
      if (mine) return { id, row: mine.id, data: mine.data };
      const sample = this.sample(actor, kind).find((s) => s.id === id);
      if (!sample) throw new RideError("not_found");
      return { id, row: null, data: sample.data };
    }
    const row = (await store.get(id)) as Row<DataOf[K]> | null;
    if (!row || row.data.scope !== actor.scope) throw new RideError("not_found");
    return this.hold(kind, row);
  }

  /** The visit's own copy of a row, made now if it was still a sample. */
  async own<K extends Shared>(actor: StaffActor, kind: K, held: Held<DataOf[K]>): Promise<Held<DataOf[K]> & { row: string }> {
    if (held.row !== null) return { ...held, row: held.row };
    const key = sampleKey(actor.scope, held.id);
    const data = { ...held.data, [KEY[kind]]: key, scope: actor.scope } as DataOf[K];
    // A copy never counts as an online driver, so it is never offered a real request.
    if (kind === "people") (data as PersonData).online_until = 0;
    const store = this.store(kind);
    const row = ((await store.create(data as never)) ?? (await store.first([eq(KEY[kind], key)]))) as Row<DataOf[K]> | null;
    if (!row) throw new RideError("unavailable");
    return { id: held.id, row: row.id, data: row.data };
  }

  /** Changes a row nobody else has changed since it was read. */
  async change<K extends "disputes" | "actions" | "rides">(kind: K, held: Held<DataOf[K]> & { row: string }, change: Partial<DataOf[K]>): Promise<Held<DataOf[K]> & { row: string }> {
    const next = { ...change, rev: held.data.rev + 1 };
    if (!(await this.store(kind).patchIf(held.row, [eq("rev", held.data.rev)], next as never))) throw new RideError("conflict");
    return { ...held, data: { ...held.data, ...next } };
  }
}

/** A ride as it stands now, whoever or whatever drives it. */
export const rideNow = (data: TripData, now: number): TripData => (data.sample_id === "" ? advance(data, now) : rideAt(data, now));
