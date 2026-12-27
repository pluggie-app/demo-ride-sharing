import type { MessageData, PersonData, PayoutData, Person } from "../core/people";
import { DUE_MS, PRIORITY_OF, type Action, type ActionData, type Dispute, type DisputeData, type DisputeReason, type DisputeStatus } from "../core/support";
import type { Trip, TripData } from "../core/trip";
import { TIERS, fareFor, shares } from "../shared/fares";
import { metresBetween } from "../shared/geo";
import { PLACES } from "../shared/places";
import type { Row } from "./store";

/**
 * A company's worth of made-up history. It is computed, not stored: the same visit always sees the
 * same rides, and only what staff change is written down. Every row's id says that it is a sample.
 */
export interface Sample {
  rides: Trip[];
  people: Person[];
  disputes: Dispute[];
  actions: Action[];
  payouts: Row<PayoutData>[];
  messages: Row<MessageData>[];
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const HISTORY_DAYS = 7;
const RIDES_A_DAY = 100;
/** Rides near and after the visit's start come closer together, so there is always traffic to look at. */
const BUSY_FROM = 3 * HOUR;
const BUSY_UNTIL = 12 * HOUR;
const BUSY_GAP = 5 * MIN;

const KINDS = { ride: "1", person: "2", dispute: "3", action: "4", payout: "5", message: "6" } as const;
const sampleId = (kind: keyof typeof KINDS, n: number): string =>
  // The odd factor spreads the last digits, which are the reference people read out.
  `5a3b1e00-000${KINDS[kind]}-4000-8000-${((n * 7_368_787 + 1_193_046) % 0x1000000).toString(16).padStart(12, "0")}`;
export const isSampleId = (id: string): boolean => id.startsWith("5a3b1e00-");

/** The same numbers every time for the same seed. */
function dice(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
const pick = <T>(list: readonly T[], at: number): T => {
  const found = list[Math.floor(at * list.length) % list.length];
  if (found === undefined) throw new Error("nothing to pick from");
  return found;
};

const FIRST = ["Amélie", "Bruno", "Chiara", "Daniel", "Elena", "Fabio", "Greta", "Hugo", "Inès", "Jonas", "Karim", "Léa", "Marco", "Nadia", "Oscar", "Paola", "Quentin", "Rosa", "Samir", "Tessa", "Ugo", "Valérie", "Willem", "Yara", "Zeno"];
const LAST = ["Arnaud", "Bianchi", "Caron", "Durand", "Esposito", "Ferrero", "Girard", "Haddad", "Imbert", "Janssen", "Keller", "Lombardi", "Moreau", "Novak", "Olivier", "Petit", "Ricci", "Santos", "Tessier", "Vidal", "Weber"];
const CARS: Record<(typeof TIERS)[number], readonly string[]> = {
  go: ["Renault Zoe, white", "Peugeot e-208, blue", "Fiat 500e, grey", "Dacia Spring, green"],
  comfort: ["Tesla Model 3, black", "Hyundai Ioniq 6, silver", "BMW i4, blue", "Volvo EX40, grey"],
  xl: ["Mercedes EQV, black", "VW ID. Buzz, white", "Peugeot e-Traveller, grey"],
};
export const DRIVER_COUNT = 32;
const RIDER_COUNT = 68;
export const DESK = ["Noor (support)", "Felix (support)", "Mila (support)"];
const MANAGER = "Ada (operations)";
const CASHIER = "Ines (finance)";

const person = (n: number, anchor: number): PersonData => {
  const roll = dice(n + 71);
  const driver = n < DRIVER_COUNT;
  const tier = n % 8 === 7 ? "xl" : n % 3 === 1 ? "comfort" : "go";
  const pending = driver && n >= DRIVER_COUNT - 5;
  const made = anchor - (pending ? (2 + 9 * roll()) * HOUR : (20 + 380 * roll()) * DAY);
  const count = driver && !pending ? 40 + Math.floor(900 * roll()) : 0;
  const at = pick(PLACES, roll());
  const suspended = n === 21 || n === DRIVER_COUNT + 12;
  return {
    person_key: `sample:${sampleId("person", n)}`,
    scope: "sample",
    name: `${FIRST[(n * 7) % FIRST.length]} ${LAST[(n * 11 + Math.floor(n / 25)) % LAST.length]}`,
    is_staff: false,
    driver_status: pending ? "pending" : driver ? "approved" : "none",
    tier,
    car: driver ? pick(CARS[tier], roll()) : "",
    plate: driver ? `SMP ${String(100 + n * 13).padStart(3, "0")}` : "",
    applied_at: driver ? made : 0,
    online_until: driver && !pending && !suspended && n % 3 !== 2 ? Number.MAX_SAFE_INTEGER : 0,
    lat: driver ? at.lat + (roll() - 0.5) * 0.0024 : 0,
    lng: driver ? at.lng + (roll() - 0.5) * 0.0024 : 0,
    seen_at: 0,
    stars_total: Math.round(count * (4.4 + 0.58 * roll())),
    stars_count: count,
    created_at: made,
    credit: !driver && n % 17 === 0 ? 500 : 0,
    suspended,
    suspend_notice: suspended ? (driver ? "Your insurance has run out. Send the new one to drive again." : "Three unpaid rides. Pay them to ride again.") : "",
    documents_ok: !driver ? "" : pending ? (n % 2 ? "licence" : "licence registration") : "licence insurance registration",
    sample_id: sampleId("person", n),
  };
};

function ride(n: number, requested: number, people: Person[]): Trip {
  const roll = dice(n * 31 + 5);
  const from = pick(PLACES, roll());
  const others = PLACES.filter((p) => metresBetween(p, from) > 500);
  const to = pick(others, roll());
  const drivers = people.slice(0, DRIVER_COUNT - 5).filter((p) => !p.data.suspended);
  const driver = pick(drivers, roll()).data;
  const rider = pick(people.slice(DRIVER_COUNT), roll()).data;
  const tier = roll() < 0.6 ? "go" : driver.tier;
  const distance = Math.round(metresBetween(from, to) * (1.5 + 0.5 * roll()));
  const duration = Math.round(distance / 4.2 + 90 + 200 * roll());
  const fate = roll();
  const cancelled = fate < 0.07;
  const unmatched = !cancelled && fate < 0.09;
  const accepted = requested + (15 + 60 * roll()) * 1000;
  const approach = Math.round(150 + 330 * roll());
  const arrived = accepted + approach * 1000;
  const started = arrived + (40 + 160 * roll()) * 1000;
  const ended = cancelled ? accepted + approach * 600 : unmatched ? requested + 5 * MIN : started + duration * 1000;
  const start = pick(PLACES, roll());
  const rated = !cancelled && !unmatched && roll() < 0.55;
  const stars = rated ? (roll() < 0.78 ? 5 : roll() < 0.6 ? 4 : roll() < 0.6 ? 3 : 1) : 0;
  const id = sampleId("ride", n);
  const data: TripData = {
    request_key: `sample:${id}`,
    rev: 1,
    scope: "sample",
    status: cancelled ? "cancelled" : unmatched ? "unmatched" : "completed",
    tier,
    rider_key: rider.person_key,
    rider_name: rider.name,
    simulated_rider: true,
    driver_key: unmatched ? "" : driver.person_key,
    driver_name: unmatched ? "" : driver.name,
    driver_car: unmatched ? "" : driver.car,
    driver_plate: unmatched ? "" : driver.plate,
    simulated_driver: true,
    offer_expires_at: 0,
    declined_by: "",
    from_label: from.name,
    from_lat: from.lat,
    from_lng: from.lng,
    to_label: to.name,
    to_lat: to.lat,
    to_lng: to.lng,
    distance_m: distance,
    duration_s: duration,
    fare: fareFor(tier, distance, duration),
    approach_s: unmatched ? 0 : approach,
    start_lat: unmatched ? 0 : start.lat + 0.0008,
    start_lng: unmatched ? 0 : start.lng - 0.0006,
    car_lat: 0,
    car_lng: 0,
    car_at: 0,
    requested_at: requested,
    accepted_at: unmatched ? 0 : accepted,
    arrived_at: cancelled || unmatched ? 0 : arrived,
    started_at: cancelled || unmatched ? 0 : started,
    ended_at: ended,
    card: "approved",
    payment_status: cancelled || unmatched ? "none" : roll() < 0.03 ? "failed" : "paid",
    payment_id: "",
    payment_tries: cancelled || unmatched ? 0 : 1,
    stars,
    comment: stars === 5 && roll() < 0.2 ? "Smooth ride, thank you." : stars === 1 ? "Took a strange way round." : "",
    refunded: 0,
    refund_notice: "",
    adjustment: 0,
    adjustment_notice: "",
    credit_used: 0,
    cancelled_by: "",
    cancel_notice: "",
    sample_id: id,
  };
  return { id, data };
}

/** A sample ride at a moment: rides around the visit's start are still under way. */
export function rideAt(data: TripData, now: number): TripData {
  // A staff member already ended it, or it never drove.
  if (now >= data.ended_at) return data;
  const under = { ...data, ended_at: 0, stars: 0, comment: "", payment_status: "none" as const, payment_tries: 0 };
  if (data.started_at > 0 && now >= data.started_at) return { ...under, status: "on_trip" };
  if (data.arrived_at > 0 && now >= data.arrived_at) return { ...under, status: "waiting", started_at: 0 };
  if (data.accepted_at > 0 && now >= data.accepted_at) return { ...under, status: "to_pickup", arrived_at: 0, started_at: 0 };
  return { ...under, status: "searching", accepted_at: 0, arrived_at: 0, started_at: 0, driver_key: "", driver_name: "" };
}

const CLAIMS: ReadonlyArray<{ reason: DisputeReason; by: "rider" | "driver"; said: string; reply: string }> = [
  { reason: "fare", by: "rider", said: "I was charged more than the price I saw when I booked.", reply: "I am comparing the booked price with the way the car took." },
  { reason: "route", by: "rider", said: "The driver went the long way round the port and it took twice as long.", reply: "The car's track is longer than the usual way. I am checking the road works that day." },
  { reason: "wait", by: "driver", said: "I waited eleven minutes at the pickup and was not paid for it.", reply: "I can see the arrival time and the start of the ride. Checking the waiting rule." },
  { reason: "behaviour", by: "rider", said: "The driver was on the phone for most of the ride.", reply: "Thank you for telling us. I have asked the driver for their side." },
  { reason: "vehicle", by: "rider", said: "The air conditioning did not work and the car was very hot.", reply: "I have asked the driver to have the car checked." },
  { reason: "lost_item", by: "rider", said: "I left a grey laptop sleeve on the back seat.", reply: "I have asked the driver to look and to call you." },
  { reason: "damage", by: "driver", said: "Coffee was spilled on the back seat. I had to stop work to have it cleaned.", reply: "Please send the cleaning receipt and I can go on from there." },
  { reason: "wait", by: "rider", said: "The car stopped two streets from the door I set, and I missed my train.", reply: "I am checking where the car stopped." },
  { reason: "safety", by: "rider", said: "The driver went through a red light near the tunnel.", reply: "This is with me now. I have paused the driver's requests while I look." },
];

const CASES: ReadonlyArray<[DisputeStatus, number]> = [
  ["open", 9],
  ["in_review", 7],
  ["waiting", 5],
  ["approval", 4],
  ["refunded", 13],
  ["adjusted", 6],
  ["rejected", 8],
];

const line = (n: number, data: Partial<ActionData> & Pick<ActionData, "kind" | "target_kind" | "target_id" | "target_label" | "actor_role" | "actor_name" | "at">): Action => ({
  id: sampleId("action", n),
  data: {
    action_key: `sample:${sampleId("action", n)}`,
    scope: "sample",
    rev: 1,
    state: "done",
    ride_id: "",
    dispute_id: "",
    before: "",
    after: "",
    reason: "",
    notice: "",
    amount: 0,
    driver_amount: 0,
    decided_by: "",
    decided_at: 0,
    decision: "",
    ...data,
  },
});

/** Cases on finished, paid rides; each closed one has moved its ride's money. */
function cases(rides: Trip[], anchor: number): Pick<Sample, "disputes" | "actions"> {
  const disputes: Dispute[] = [];
  const actions: Action[] = [];
  const paid = rides.filter((r) => r.data.payment_status === "paid" && r.data.ended_at < anchor - 20 * MIN);
  const states = CASES.flatMap(([status, count]) => Array.from({ length: count }, () => status));
  states.forEach((status, n) => {
    const roll = dice(n * 97 + 13);
    const closed = ["refunded", "adjusted", "rejected"].includes(status);
    const claims = CLAIMS.filter((c) => (status === "adjusted" ? c.by === "driver" : status === "refunded" || status === "approval" ? c.by === "rider" && c.reason !== "lost_item" : status === "rejected" ? c.reason === "fare" || c.reason === "route" : true));
    const claim = pick(claims, roll());
    // Open cases sit on the newest rides, closed ones further back.
    const age = closed ? 140 + n * 9 : 2 + n * 4;
    const ride = paid[paid.length - 1 - age];
    if (!ride) throw new Error("the sample has too few rides");
    const { data: r } = ride;
    const id = sampleId("dispute", n);
    const opened = Math.min(r.ended_at + (8 + 70 * roll()) * MIN, anchor - 6 * MIN);
    const owner = status === "open" ? "" : pick(DESK, roll());
    const priority = PRIORITY_OF[claim.reason];
    const full = roll() < 0.35;
    const refund = status === "refunded" ? (full ? r.fare : Math.round((r.fare * (0.2 + 0.3 * roll())) / 50) * 50) : 0;
    const adjustment = status === "adjusted" ? 300 + 100 * Math.floor(5 * roll()) : 0;
    const closedAt = closed ? Math.min(opened + DUE_MS[priority] * (0.2 + 0.7 * roll()), anchor - 5 * MIN) : 0;
    const answer = {
      refunded: "You are right, and we have given the money back to your card.",
      adjusted: "We have added this to your earnings. Thank you for the details.",
      rejected: "We checked the ride and the price was right, so we are leaving it as it is.",
    }[status as string];
    const data: DisputeData = {
      dispute_key: `sample:${id}`,
      scope: "sample",
      rev: 1,
      sample_id: id,
      ride_id: ride.id,
      opened_by: claim.by,
      opener_name: claim.by === "rider" ? r.rider_name : r.driver_name,
      reason: claim.reason,
      summary: claim.said,
      status,
      priority,
      owner,
      opened_at: opened,
      due_at: opened + DUE_MS[priority],
      closed_at: closedAt,
      refund,
      adjustment,
      answer: answer ?? "",
    };
    disputes.push({ id, data });
    const about = { target_kind: "dispute" as const, target_id: id, target_label: claim.reason, ride_id: ride.id, dispute_id: id };
    const add = (part: Partial<ActionData> & Pick<ActionData, "kind" | "actor_role" | "actor_name" | "at">): void => {
      actions.push(line(actions.length, { ...about, ...part }));
    };
    add({ kind: "open_dispute", actor_role: claim.by, actor_name: data.opener_name, at: opened, notice: claim.said, after: "open" });
    if (owner === "") return;
    const taken = opened + (3 + 20 * roll()) * MIN;
    const at = (minutes: number): number => Math.min(taken + minutes * MIN, (closedAt || anchor) - MIN);
    add({ kind: "take_dispute", actor_role: "support", actor_name: owner, at: at(0), before: "No owner", after: owner });
    add({ kind: "message", actor_role: "support", actor_name: owner, at: at(4), notice: claim.reply });
    if (status === "waiting") add({ kind: "message", actor_role: "support", actor_name: owner, at: at(9), notice: "Could you send us a photo or the time it happened?" });
    if (status === "approval")
      add({ kind: "refund", state: "approval", target_kind: "ride", target_id: ride.id, target_label: "", actor_role: "support", actor_name: owner, at: at(12), amount: r.fare, before: "0", after: String(r.fare), reason: "The car's track backs the rider up. Full fare back.", notice: "We are sorry about this ride. The full fare is on its way back to you." });
    if (status === "refunded") {
      r.refunded = refund;
      r.refund_notice = data.answer;
      const over = refund > 500;
      add({ kind: "refund", target_kind: "ride", target_id: ride.id, target_label: "", actor_role: "support", actor_name: owner, at: closedAt, amount: refund, before: "0", after: String(refund), reason: "The rider's account matches the ride's track.", notice: data.answer, ...(over ? { decided_by: MANAGER, decided_at: closedAt, decision: "Agreed." } : {}) });
    }
    if (status === "adjusted") {
      r.adjustment = adjustment;
      r.adjustment_notice = data.answer;
      add({ kind: "adjust_driver", target_kind: "ride", target_id: ride.id, target_label: "", actor_role: "support", actor_name: owner, at: closedAt, driver_amount: adjustment, before: "0", after: String(adjustment), reason: "Waiting time and receipt checked.", notice: data.answer });
    }
    if (status === "rejected") add({ kind: "reject_dispute", actor_role: "support", actor_name: owner, at: closedAt, before: "in_review", after: "rejected", reason: "Booked price and charged price are the same.", notice: data.answer });
  });
  return { disputes, actions };
}

/** What each sample driver has earned on the sample rides, paid out up to two days before the visit. */
function payouts(rides: Trip[], people: Person[], anchor: number): Row<PayoutData>[] {
  const until = anchor - 2 * DAY;
  const out: Row<PayoutData>[] = [];
  people.slice(0, DRIVER_COUNT - 5).forEach(({ data: p }, n) => {
    const mine = rides.filter((r) => r.data.driver_key === p.person_key && r.data.payment_status === "paid");
    const sum = (list: Trip[]): number => list.reduce((s, r) => s + shares(r.data.fare).driver + r.data.adjustment, 0);
    const base = { scope: "sample", driver_key: p.person_key, driver_name: p.name };
    const early = sum(mine.filter((r) => r.data.ended_at < until));
    if (early > 0) out.push({ id: sampleId("payout", n * 2), data: { ...base, payout_key: `sample:${n}:1`, amount: early, status: "paid", requested_at: until, paid_at: until + 5 * HOUR } });
    const late = sum(mine.filter((r) => r.data.ended_at >= until && r.data.ended_at < anchor - DAY));
    if (late > 0 && n % 4 === 0) out.push({ id: sampleId("payout", n * 2 + 1), data: { ...base, payout_key: `sample:${n}:2`, amount: late, status: "requested", requested_at: anchor - (1 + n) * 20 * MIN, paid_at: 0 } });
  });
  return out;
}

/** The rest of the staff's week: people paid, checked and suspended. */
function routine(from: number, people: Person[], paid: Row<PayoutData>[]): Action[] {
  const out: Action[] = [];
  const add = (part: Pick<ActionData, "kind" | "actor_role" | "actor_name" | "at"> & Partial<ActionData>): void => {
    out.push(line(from + out.length, { target_kind: "person", target_id: "", target_label: "", ...part }));
  };
  paid.forEach(({ id, data: p }, n) => {
    if (p.status === "paid") add({ kind: "pay_out", target_kind: "payout", target_id: id, target_label: p.driver_name, actor_role: "finance", actor_name: CASHIER, at: p.paid_at + n * 40_000, amount: p.amount, before: "requested", after: "paid", reason: "Weekly payout" });
  });
  people.forEach(({ id, data: p }, n) => {
    const who = { target_id: id, target_label: p.name, actor_role: "ops" as const, actor_name: MANAGER };
    if (p.suspended) add({ ...who, kind: "suspend", at: paid[0] ? paid[0].data.requested_at - n * HOUR : p.created_at, before: "Active", after: "Suspended", reason: p.driver_status === "none" ? "Three card payments failed in a row." : "The insurance on file ended.", notice: p.suspend_notice });
    if (p.driver_status === "pending")
      p.documents_ok.split(" ").forEach((document, k) => add({ ...who, kind: "review_document", at: p.applied_at + (20 + 9 * k) * MIN, after: document }));
  });
  return out;
}

const LETTERS: ReadonlyArray<{ topic: string; body: string }> = [
  { topic: "ride", body: "I think I left a blue umbrella in the car this morning. Who can I ask?" },
  { topic: "driver", body: "I drive an electric van and would like to join. Which papers do you need?" },
  { topic: "other", body: "We run a small hotel by the port. Can we book rides for our guests and pay once a month?" },
  { topic: "ride", body: "Can I book a car for tomorrow at six in the morning?" },
  { topic: "privacy", body: "Please tell me how long you keep my trips." },
  { topic: "ride", body: "The driver waited while I found my keys. Please thank them for me." },
];
const messages = (people: Person[], anchor: number): Row<MessageData>[] =>
  LETTERS.map(({ topic, body }, n) => {
    const name = pick(people.slice(DRIVER_COUNT), (n * 0.17 + 0.05) % 1).data.name;
    return { id: sampleId("message", n), data: { scope: "sample", name, email: `person${n + 1}@example.com`, topic, body, done: false, sent_at: anchor - (n * 5 + 1) * HOUR - 13 * MIN } };
  });

const made = new Map<number, Sample>();

/** The sample company as it stands for a visit that began at `anchor`. Later rides carry later times. */
export function sampleFor(anchor: number): Sample {
  const known = made.get(anchor);
  if (known) return known;
  const people = Array.from({ length: DRIVER_COUNT + RIDER_COUNT }, (_, n) => ({ id: sampleId("person", n), data: person(n, anchor) }));
  const roll = dice(4242);
  const times: number[] = [];
  const quiet = HISTORY_DAYS * RIDES_A_DAY;
  const span = HISTORY_DAYS * DAY - BUSY_FROM;
  for (let n = 0; n < quiet; n++) times.push(anchor - HISTORY_DAYS * DAY + ((n + roll()) * span) / quiet);
  for (let t = -BUSY_FROM; t < BUSY_UNTIL; t += BUSY_GAP) times.push(anchor + t + roll() * BUSY_GAP);
  const rides = times.map((t, n) => ride(n, Math.round(t), people));
  const { disputes, actions } = cases(rides, anchor);
  const paid = payouts(rides, people, anchor);
  const world = { rides, people, disputes, actions: [...actions, ...routine(actions.length, people, paid)], payouts: paid, messages: messages(people, anchor) };
  // One worker serves many visits; a handful of worlds is enough to keep.
  if (made.size >= 8) made.delete(made.keys().next().value ?? 0);
  made.set(anchor, world);
  return world;
}
