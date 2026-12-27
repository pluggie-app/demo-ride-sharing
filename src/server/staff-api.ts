import type * as z from "zod";
import { checkedOf, type StaffActor } from "../core/people";
import { creditLimitOf, type ActionData, type DisputeData } from "../core/support";
import type { TripData } from "../core/trip";
import { shares } from "../shared/fares";
import * as Staff from "../shared/staff";
import { json, payoutView, tripView, type Call, type Handler } from "./api";
import { RideError } from "../core/errors";
import type { HeldPerson, PeopleDesk, PersonSums } from "./people-desk";
import type { Office } from "./office";
import type { Held } from "./records";
import { isSampleId } from "./sample";
import { leftToRefund, rideLabel, type Case, type Support } from "./support";

const personId = (key: string, own?: Map<string, string>): string => /^(?:sample|.+:s):([0-9a-f-]{36})$/.exec(key)?.[1] ?? own?.get(key) ?? "";

const rideRow = (r: Held<TripData>, dispute: Held<DisputeData> | null): Staff.RideRow => ({
  id: r.id,
  sample: isSampleId(r.id),
  status: r.data.status,
  tier: r.data.tier,
  from: r.data.from_label,
  to: r.data.to_label,
  rider: r.data.rider_name,
  driver: r.data.status === "searching" ? "" : r.data.driver_name,
  fare: r.data.fare,
  refunded: r.data.refunded,
  payment: r.data.payment_status,
  requestedAt: r.data.requested_at,
  dispute: dispute?.data.status ?? null,
});

const staffRide = (r: Held<TripData>, own?: Map<string, string>): Staff.StaffRide => ({
  ...tripView({ id: r.id, data: r.data }),
  sample: isSampleId(r.id),
  riderId: personId(r.data.rider_key, own),
  driverId: personId(r.data.driver_key, own),
  adjustment: r.data.adjustment,
  platformShare: shares(r.data.fare).platform,
  left: leftToRefund(r.data),
});

const actionView = ({ id, data: a }: Held<ActionData>): Staff.ActionView => ({
  id,
  sample: isSampleId(id),
  kind: a.kind,
  state: a.state,
  target: { kind: a.target_kind, id: a.target_id, label: a.target_label },
  rideId: a.ride_id,
  disputeId: a.dispute_id,
  role: a.actor_role,
  name: a.actor_name,
  before: a.before,
  after: a.after,
  reason: a.reason,
  notice: a.notice,
  toRider: a.amount,
  toDriver: a.driver_amount,
  at: a.at,
  decidedBy: a.decided_by,
  decidedAt: a.decided_at,
  decision: a.decision,
});

const disputeView = ({ id, data: d }: Held<DisputeData>): Staff.DisputeView => ({
  id,
  sample: isSampleId(id),
  rideId: d.ride_id,
  openedBy: d.opened_by,
  opener: d.opener_name,
  reason: d.reason,
  summary: d.summary,
  status: d.status,
  priority: d.priority,
  owner: d.owner,
  openedAt: d.opened_at,
  dueAt: d.due_at,
  closedAt: d.closed_at,
  refund: d.refund,
  adjustment: d.adjustment,
  answer: d.answer,
});

const personRow = ({ id, data: p }: HeldPerson, sums: PersonSums): Staff.PersonRow => ({
  id,
  sample: isSampleId(id),
  name: p.name,
  driver: p.driver_status,
  suspended: p.suspended,
  tier: p.tier,
  car: p.car,
  plate: p.plate,
  rating: p.stars_count > 0 ? p.stars_total / p.stars_count : null,
  credit: p.credit,
  ...sums,
});

const CASE_STATUS = { open: "received", in_review: "looking", approval: "looking", waiting: "waiting", refunded: "closed", adjusted: "closed", rejected: "closed" } as const;

/** Built from the few fields the person may see, so nothing internal can slip in. */
export function caseView({ dispute: { data: d }, messages }: Case, party: "rider" | "driver"): Staff.CaseView {
  return {
    reason: d.reason,
    summary: d.summary,
    status: CASE_STATUS[d.status],
    outcome: d.status === "refunded" || d.status === "adjusted" || d.status === "rejected" ? d.status : null,
    refund: party === "rider" ? d.refund : 0,
    adjustment: party === "driver" ? d.adjustment : 0,
    answer: d.answer,
    openedAt: d.opened_at,
    messages: messages
      .filter((m) => m.data.notice !== "" && m.data.kind !== "open_dispute")
      .map((m) => ({ id: m.id, mine: m.data.actor_role === party, from: m.data.actor_role === party ? "You" : "Wayfare support", text: m.data.notice, at: m.data.at })),
  };
}

export interface StaffDeps {
  support: Support;
  desk: PeopleDesk;
  office: Office;
  read: <S extends z.ZodType>(request: Request, schema: S) => Promise<z.infer<S>>;
  asStaff: (call: Call) => StaffActor;
  now: () => number;
}

/** The staff panel's calls. Each asks the core, which refuses what the role may not do. */
export function staffRoutes({ support, desk, office, read, asStaff, now }: StaffDeps): Record<string, Handler> {
  const done = (): Response => json({ ok: true });
  const money = (a: Held<ActionData>): Response => json({ state: a.data.state } satisfies z.infer<typeof Staff.MoneyAnswer>);

  return {
    "GET /staff/rides": async (c) => {
      const filter = Staff.RideFilter.safeParse(Object.fromEntries(c.url.searchParams));
      if (!filter.success) throw new RideError("bad_request");
      const found = await support.searchRides(asStaff(c), filter.data);
      return json({ ...found, now: now(), rides: found.rides.map((r) => rideRow(r, r.dispute)) } satisfies Staff.RidesAnswer);
    },
    "GET /staff/rides/:id": async (c) => {
      const actor = asStaff(c);
      const [p, own] = await Promise.all([support.ridePage(actor, c.id), isSampleId(c.id) ? undefined : desk.idsOf(actor)]);
      return json({ now: now(), ride: staffRide(p.ride, own), actions: p.actions.map(actionView), disputes: p.disputes.map(disputeView) } satisfies Staff.RideAnswer);
    },
    "GET /staff/rides/:id/drivers": async (c) => json({ drivers: await support.driversFor(asStaff(c), c.id) }),
    "POST /staff/rides/:id/notes": async (c) => {
      const actor = asStaff(c);
      const { reason, evidence } = await read(c.request, Staff.NoteInput);
      await support.note(actor, c.id, evidence ? "evidence" : "note", reason);
      return done();
    },
    "POST /staff/rides/:id/cancel": async (c) => {
      const actor = asStaff(c);
      await support.cancelRide(actor, c.id, await read(c.request, Staff.WhyInput));
      return done();
    },
    "POST /staff/rides/:id/reassign": async (c) => {
      const actor = asStaff(c);
      const { driverId, ...why } = await read(c.request, Staff.ReassignInput);
      await support.reassign(actor, c.id, driverId, why);
      return done();
    },
    "POST /staff/rides/:id/fare": async (c) => {
      const actor = asStaff(c);
      const { fare, ...why } = await read(c.request, Staff.FareInput);
      return money(await support.correctFare(actor, c.id, fare, why));
    },
    "POST /staff/rides/:id/refund": async (c) => {
      const actor = asStaff(c);
      const ask = await read(c.request, Staff.MoneyInput);
      return money(await support.giveBack(actor, c.id, { ...ask, kind: ask.toRider > 0 ? "refund" : "adjust_driver" }));
    },
    "POST /staff/rides/:id/disputes": async (c) => {
      const actor = asStaff(c);
      return json({ id: await support.openByStaff(actor, c.id, await read(c.request, Staff.OpenDisputeInput)) } satisfies z.infer<typeof Staff.OpenedAnswer>);
    },

    "GET /staff/disputes": async (c) => {
      const { disputes, approvals, rides } = await support.listDisputes(asStaff(c));
      const rows = disputes.map((d) => {
        const ride = rides.get(d.data.ride_id);
        return { ...disputeView(d), route: ride ? rideLabel(ride) : "", fare: ride?.fare ?? 0 };
      });
      return json({ now: now(), disputes: rows, approvals: approvals.map(actionView) } satisfies Staff.DisputesAnswer);
    },
    "GET /staff/disputes/:id": async (c) => {
      const actor = asStaff(c);
      const [p, own] = await Promise.all([support.disputePage(actor, c.id), isSampleId(c.id) ? undefined : desk.idsOf(actor)]);
      return json({ now: now(), dispute: disputeView(p.dispute), ride: staffRide(p.ride, own), actions: p.actions.map(actionView) } satisfies Staff.DisputeAnswer);
    },
    "POST /staff/disputes/:id/take": async (c) => {
      await support.take(asStaff(c), c.id);
      return done();
    },
    "POST /staff/disputes/:id/priority": async (c) => {
      const actor = asStaff(c);
      const { priority, reason } = await read(c.request, Staff.PriorityInput);
      await support.setPriority(actor, c.id, priority, reason);
      return done();
    },
    "POST /staff/disputes/:id/reply": async (c) => {
      const actor = asStaff(c);
      const { notice, ask } = await read(c.request, Staff.ReplyInput);
      await support.reply(actor, c.id, notice, ask);
      return done();
    },
    "POST /staff/disputes/:id/notes": async (c) => {
      const actor = asStaff(c);
      const { reason, evidence } = await read(c.request, Staff.NoteInput);
      const { dispute } = await support.disputePage(actor, c.id);
      await support.note(actor, dispute.data.ride_id, evidence ? "evidence" : "note", reason, c.id);
      return done();
    },
    "POST /staff/disputes/:id/settle": async (c) => {
      const actor = asStaff(c);
      return money(await support.settleDispute(actor, c.id, await read(c.request, Staff.MoneyInput)));
    },
    "POST /staff/disputes/:id/reject": async (c) => {
      const actor = asStaff(c);
      await support.reject(actor, c.id, await read(c.request, Staff.WhyInput));
      return done();
    },
    "GET /staff/overview": async (c) => {
      const { active, ...rest } = await office.overview(asStaff(c));
      return json({ now: now(), ...rest, active: active.map((r) => staffRide(r)) } satisfies Staff.OverviewAnswer);
    },
    "GET /staff/finance": async (c) => {
      const actor = asStaff(c);
      const [{ payouts, ...rest }, own] = await Promise.all([office.finance(actor), desk.idsOf(actor)]);
      const rows = payouts.map((p) => ({ ...payoutView(p.id, p.data), sample: isSampleId(p.id), driverId: personId(p.data.driver_key, own) }));
      return json({ now: now(), ...rest, payouts: rows } satisfies Staff.FinanceAnswer);
    },
    "POST /staff/payouts/:id/pay": async (c) => {
      const actor = asStaff(c);
      await office.payOut(actor, c.id, (await read(c.request, Staff.PayInput)).reason);
      return done();
    },
    "GET /staff/messages": async (c) => {
      const messages = (await office.messages(asStaff(c))).map(({ id, data: m, answer }) => ({
        id,
        sample: isSampleId(id),
        name: m.name,
        email: m.email,
        topic: m.topic,
        body: m.body,
        sentAt: m.sent_at,
        handled: answer && { by: answer.data.actor_name, at: answer.data.at, note: answer.data.reason },
      }));
      return json({ now: now(), messages } satisfies Staff.MessagesAnswer);
    },
    "POST /staff/messages/:id/close": async (c) => {
      const actor = asStaff(c);
      await office.closeMessage(actor, c.id, (await read(c.request, Staff.ReasonInput)).reason);
      return done();
    },
    "GET /staff/audit": async (c) => {
      const filter = Staff.AuditFilter.safeParse(Object.fromEntries(c.url.searchParams));
      if (!filter.success) throw new RideError("bad_request");
      const found = await office.audit(asStaff(c), filter.data);
      return json({ ...found, now: now(), actions: found.actions.map((a) => ({ ...actionView(a), decides: a.decides })) } satisfies Staff.AuditAnswer);
    },

    "GET /staff/people": async (c) => {
      const filter = Staff.PeopleFilter.safeParse(Object.fromEntries(c.url.searchParams));
      if (!filter.success) throw new RideError("bad_request");
      const found = await desk.search(asStaff(c), filter.data);
      return json({ ...found, now: now(), people: found.people.map((p) => personRow(p.person, p.sums)) } satisfies Staff.PeopleAnswer);
    },
    "GET /staff/people/:id": async (c) => {
      const actor = asStaff(c);
      const p = await desk.page(actor, c.id);
      const { data } = p.person;
      const about = new Map(p.disputes.map((d) => [d.data.ride_id, d]));
      return json({
        now: now(),
        person: {
          ...personRow(p.person, p.sums),
          online: data.online_until > now(),
          since: data.created_at,
          appliedAt: data.applied_at,
          suspendNotice: data.suspend_notice,
          checked: checkedOf(data),
          creditLeft: p.creditLeft,
          creditLimit: creditLimitOf(actor.role),
        },
        rides: p.rides.map((r) => rideRow(r, about.get(r.id) ?? null)),
        disputes: p.disputes.map(disputeView),
        actions: p.actions.map(actionView),
        payouts: p.payouts.map((x) => payoutView(x.id, x.data)),
      } satisfies Staff.PersonAnswer);
    },
    "POST /staff/people/:id/suspend": async (c) => {
      const actor = asStaff(c);
      await desk.suspend(actor, c.id, await read(c.request, Staff.WhyInput));
      return done();
    },
    "POST /staff/people/:id/restore": async (c) => {
      const actor = asStaff(c);
      await desk.restore(actor, c.id, (await read(c.request, Staff.ReasonInput)).reason);
      return done();
    },
    "POST /staff/people/:id/credit": async (c) => {
      const actor = asStaff(c);
      const { amount, ...why } = await read(c.request, Staff.CreditInput);
      await desk.credit(actor, c.id, amount, why);
      return done();
    },
    "POST /staff/people/:id/credit/resume": async (c) => {
      await desk.resumeCredit(asStaff(c), c.id);
      return done();
    },
    "POST /staff/people/:id/documents": async (c) => {
      const actor = asStaff(c);
      await desk.checkDocument(actor, c.id, (await read(c.request, Staff.DocumentInput)).document);
      return done();
    },
    "POST /staff/people/:id/decision": async (c) => {
      const actor = asStaff(c);
      const { approve, ...why } = await read(c.request, Staff.DriverDecisionInput);
      await desk.decideDriver(actor, c.id, approve, why);
      return done();
    },

    "POST /staff/actions/:id/decide": async (c) => {
      const actor = asStaff(c);
      const { agree, decision } = await read(c.request, Staff.DecideInput);
      await support.decide(actor, c.id, agree, decision);
      return done();
    },
    "POST /staff/actions/:id/resume": async (c) => {
      await support.resume(asStaff(c), c.id);
      return done();
    },
  };
}
