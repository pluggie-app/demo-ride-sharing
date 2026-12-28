import * as z from "zod";
import { ACTIONS, Refusal, type Order, type Subject } from "./decide";
import type { BooksMoney } from "./money";
import { TABLES, fromCents, type Books, type Claim, type Plan, type RowOf, type Said, collectionOf } from "./rows";

const SUBJECTS: Record<`ops_${Subject}`, Subject> = { ops_rides: "rides", ops_disputes: "disputes", ops_drivers: "drivers" };

/** What the panel sends when a person presses an action's button. */
export const ActionEvent = z.object({
  event: z.literal("panel.action"),
  action: z.string(),
  collection: z.enum(Object.keys(ACTIONS).map((s) => collectionOf(s as Subject))).transform((name) => SUBJECTS[name]),
  record: z.object({ id: z.string().min(1), data: z.record(z.string(), z.unknown()) }),
  input: z.record(z.string(), z.unknown()).nullish().transform((v) => v ?? {}),
  reason: z.string().nullish().transform((v) => v ?? ""),
  person: z.object({ id: z.string(), email: z.string().nullish() }),
  revision: z.union([z.string(), z.number()]).transform(String),
});
export type ActionEvent = z.infer<typeof ActionEvent>;

/** A run that has shown no end after this long is over: a Function is stopped after 30 seconds. */
const GIVEN_UP_MS = 45_000;

type Subjects = { [S in Subject]: RowOf<S> };

/** Runs an action once. A run that stopped half way is finished by pressing the same button again. */
export class PanelActions {
  constructor(
    private readonly books: Books,
    private readonly money: BooksMoney,
    private readonly now: () => number = Date.now,
  ) {}

  async run(event: ActionEvent, runId: string): Promise<Said> {
    const runKey = `${event.collection}:${event.record.id}:${event.revision}`;
    const [earlier] = await this.books.find("staff_actions", { run_key: runKey });
    if (earlier?.state === "done") {
      if (earlier.plan && this.isSame(earlier, event)) return earlier.plan.said;
      throw new Refusal("changed");
    }

    const seen = await this.read(event);
    const lock = this.lockOf(event.collection, seen);
    const [holder] = await this.books.find("staff_actions", { lock });
    if (holder) {
      if (this.now() - Date.parse(holder.at) < GIVEN_UP_MS) throw new Refusal("busy");
      if (holder.plan) {
        await this.books.change("staff_actions", holder.id, { at: this.time() });
        const said = await this.finish(holder.id, holder.plan);
        // Somebody already decided the earlier action, so it is finished whoever comes next.
        if (!this.isSame(holder, event)) throw new Refusal("unfinished", holder.action);
        return said;
      }
      // It stopped before its plan was written, so it moved nothing.
      await this.books.remove("staff_actions", holder.id);
    }

    const about = "name" in seen ? seen.name : seen.reference;
    const claim = await this.books.create("staff_actions", {
      about,
      action: event.action,
      state: "checking",
      person: event.person.email ?? event.person.id,
      reason: event.reason,
      at: this.time(),
      revision: event.revision,
      run_id: runId,
      run_key: runKey,
      lock,
      target: this.targetOf(event),
      input: event.input,
      source: seen.source,
      ...(event.collection === "disputes" ? { dispute: event.record.id } : {}),
      ...(event.collection === "drivers" ? { driver: event.record.id } : {}),
      ...(event.collection === "rides" ? { ride: event.record.id } : {}),
    });
    if (claim === null) throw new Refusal("busy");

    const plan = await this.plan(event, claim);
    await this.books.change("staff_actions", claim, {
      state: "started",
      plan,
      ...(plan.money ? { ride: plan.money.ride, amount: fromCents(plan.money.toRider + plan.money.toDriver) } : {}),
    });
    return this.finish(claim, plan);
  }

  /** Decides on the record as it is under the lock. A refusal lets the lock go. */
  private async plan(event: ActionEvent, claim: string): Promise<Plan> {
    try {
      const { collection } = event;
      const fresh = await this.read(event);
      const order: Order = { input: event.input, reason: event.reason, person: event.person.email ?? "Wayfare staff", now: this.time() };
      const decide = <S extends Subject>(subject: S, row: Subjects[S]): Plan | Promise<Plan> => {
        const actions = ACTIONS[subject] as unknown as Record<string, (r: Subjects[S], o: Order, b: Books) => Plan | Promise<Plan>>;
        const action = Object.hasOwn(actions, event.action) ? actions[event.action] : undefined;
        if (!action) throw new Refusal("bad_request", event.action);
        return action(row, order, this.books);
      };
      return await decide(collection, fresh as Subjects[typeof collection]);
    } catch (err) {
      if (err instanceof Refusal) await this.books.remove("staff_actions", claim);
      throw err;
    }
  }

  /** Payment, then ledger, then the records, so a record never claims money that did not move. */
  private async finish(claim: string, plan: Plan): Promise<Said> {
    const payment = plan.money ? await this.move(claim, plan.money) : null;
    for (const { table, id, data } of plan.writes) await this.books.change(table, id, table === "rides" && payment !== null ? { ...data, payment_id: payment } : data);
    if (plan.message) await this.books.create("dispute_messages", { ...plan.message, sent_by: "staff", sent_at: this.time(), message_key: `action:${claim}` });
    await this.books.change("staff_actions", claim, { state: "done", done_at: this.time(), lock: `done:${claim}` });
    return plan.said;
  }

  private async move(claim: string, money: NonNullable<Plan["money"]>): Promise<string> {
    const ride = await this.books.get("rides", money.ride);
    if (!ride) throw new Error(`ride ${money.ride} is gone`);
    const payment = await this.money.paymentOf(ride);
    if (money.toRider > 0 && !(await this.money.refund(payment, `wayfare-panel-refund-${claim}`, money.toRider, money.reason))) {
      await this.books.remove("staff_actions", claim);
      throw new Refusal("payment_refused");
    }
    await this.money.giveBack(`wayfare-panel-return-${claim}`, money.toRider, money.toDriver);
    return payment;
  }

  /** The record as it is now, refused when it is no longer what the person was looking at. */
  private async read(event: ActionEvent): Promise<Subjects[Subject]> {
    const row = await this.books.get(event.collection, event.record.id);
    if (!row) throw new Refusal("not_found");
    const shown = TABLES[event.collection].partial().safeParse(event.record.data);
    if (!shown.success) throw new Refusal("bad_request", "record");
    const now: Record<string, unknown> = row;
    for (const [field, value] of Object.entries(shown.data)) if (field in event.record.data && now[field] !== value) throw new Refusal("changed");
    return row;
  }

  /** Money and state of one ride move one at a time, whether staff came by the ride or by a dispute. */
  private lockOf(subject: Subject, row: Subjects[Subject]): string {
    return subject === "disputes" && "ride" in row && row.ride !== "" ? `rides:${row.ride}` : `${subject}:${row.id}`;
  }
  private targetOf = (event: ActionEvent): string => `${event.collection}:${event.record.id}`;
  private isSame = (claim: Claim, event: ActionEvent): boolean => claim.action === event.action && claim.target === this.targetOf(event) && sorted(claim.input) === sorted(event.input);
  private time = (): string => new Date(this.now()).toISOString();
}

const sorted = (input: Record<string, unknown>): string => JSON.stringify(Object.entries(input).sort(([a], [b]) => a.localeCompare(b)));
