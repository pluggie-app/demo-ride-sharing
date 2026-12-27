import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { DisputeReason, Priority, isClosed } from "../../core/support";
import * as Api from "../../shared/api";
import { TIER_INFO, TIERS } from "../../shared/fares";
import * as Staff from "../../shared/staff";
import type { StaffView } from "../../shared/staff-view";
import { get, post } from "../api";
import { useClock, useLoaded, useWork } from "../hooks";
import { LiveMap, type Pin } from "../map";
import { carNow } from "../rider";
import type { Streets } from "../streets";
import { Button, Empty, Loading, Problem, Stars, Temp, TripLine, euros, km, mins, when } from "../ui";
import { Ask, CaseStatus, GiveMoney, Notice, Reason, Ref, Refused, RideStatus, Sample, Timeline, parseEuros, type Moment } from "./parts";
import { refine } from "./route";
import { PRIORITY_WORDS, REASON_WORDS } from "./words";

const STATE_WORDS: Record<Staff.RideFilter["state"], string> = {
  all: "All rides",
  active: "On now",
  completed: "Finished",
  cancelled: "Cancelled",
  unmatched: "No driver found",
  refunded: "Refunded",
  disputed: "With a dispute",
  unpaid: "Not paid",
};
const PERIOD_WORDS: Record<Staff.RideFilter["period"], string> = { day: "Last 24 hours", week: "Last 7 days", all: "Any time" };

export function RideList({ query }: { query: URLSearchParams }): JSX.Element {
  const [words, setWords] = useState(query.get("q") ?? "");
  const text = query.toString();
  const { data, error, reload } = useWork(text, () => get(`/staff/rides?${text}`, Staff.RidesAnswer), 15_000);
  const last = useRef<Staff.RidesAnswer | null>(null);
  if (data) last.current = data;
  const shown = data ?? last.current;
  const change = (name: string, value: string, unset: string): void => {
    const next = new URLSearchParams(query);
    if (value === unset) next.delete(name);
    else next.set(name, value);
    if (name !== "page") next.delete("page");
    refine("rides", next);
  };
  useEffect(() => {
    if (words === (query.get("q") ?? "")) return;
    const t = setTimeout(() => change("q", words.trim(), ""), 300);
    return () => clearTimeout(t);
  }, [words]);
  const pick = <T extends string>(name: string, label: string, options: Record<T, string>, unset: T): JSX.Element => (
    <select aria-label={label} value={query.get(name) ?? unset} onChange={(e) => change(name, e.currentTarget.value, unset)}>
      {(Object.entries(options) as [T, string][]).map(([value, word]) => (
        <option key={value} value={value}>
          {word}
        </option>
      ))}
    </select>
  );
  return (
    <div class="sheet">
      <header class="sheet-head">
        <h1>Rides</h1>
        {shown && <p class="muted">{shown.total.toLocaleString("en-GB")} found. Sample history, except “This visit”.</p>}
      </header>
      <div class="filters" role="search">
        <input type="search" aria-label="Search rides" placeholder="Person, place, plate or W-number" value={words} onInput={(e) => setWords(e.currentTarget.value)} />
        {pick("state", "Status", STATE_WORDS, "all")}
        {pick("period", "Period", PERIOD_WORDS, "all")}
        {pick("tier", "Ride type", { any: "Any type", ...(Object.fromEntries(TIERS.map((t) => [t, TIER_INFO[t].label])) as Record<(typeof TIERS)[number], string>) }, "any")}
      </div>
      {error && <Problem text={error} retry={() => void reload()} />}
      {!shown && !error && <Loading label="Loading rides" />}
      {shown?.total === 0 && (
        <Empty title="No ride matches">
          <p>Try fewer words or another status.</p>
          <Button kind="quiet" onClick={() => (setWords(""), refine("rides", new URLSearchParams()))}>
            Show all rides
          </Button>
        </Empty>
      )}
      {shown && shown.total > 0 && (
        <div class="grid-scroll" aria-busy={!data}>
          <table class="grid rides">
            <thead>
              <tr>
                <th scope="col">Ride</th>
                <th scope="col">Asked for</th>
                <th scope="col">From and to</th>
                <th scope="col">Rider</th>
                <th scope="col">Driver</th>
                <th scope="col">Status</th>
                <th scope="col" class="num">
                  Fare
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.rides.map((r) => (
                <tr key={r.id}>
                  <td>
                    <a class="cover" href={`#/rides/${r.id}`}>
                      <Ref id={r.id} />
                    </a>
                    {!r.sample && <span class="own">This visit</span>}
                  </td>
                  <td class="muted">{when(r.requestedAt)}</td>
                  <td class="wide">
                    {r.from} <span class="muted">to</span> {r.to}
                  </td>
                  <td>{r.rider}</td>
                  <td>{r.driver || <span class="muted">None</span>}</td>
                  <td>
                    <RideStatus status={r.status} />
                    {r.dispute && !isClosed(r.dispute) && <CaseStatus status={r.dispute} />}
                  </td>
                  <td class="num">
                    {euros(r.fare)}
                    {r.refunded > 0 && <small>−{euros(r.refunded)}</small>}
                    {r.payment === "failed" && <small class="late">Not paid</small>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shown && shown.pages > 1 && (
        <nav class="pager" aria-label="Pages">
          <Button kind="quiet" disabled={shown.page <= 1} onClick={() => change("page", String(shown.page - 1), "1")}>
            Newer
          </Button>
          <span>
            {shown.page} of {shown.pages}
          </span>
          <Button kind="quiet" disabled={shown.page >= shown.pages} onClick={() => change("page", String(shown.page + 1), "1")}>
            Older
          </Button>
        </nav>
      )}
    </div>
  );
}

const rideMoments = (t: Staff.StaffRide, firstDriver?: string): Moment[] =>
  [
    { at: t.requestedAt, title: "Ride asked for", text: `${t.rider.name}, ${TIER_INFO[t.tier].label}, ${euros(t.fare)} fixed` },
    { at: t.acceptedAt, title: "Driver accepted", text: firstDriver ?? (t.driver ? `${t.driver.name}, ${t.driver.plate}` : "") },
    { at: t.arrivedAt, title: "Driver at the pick-up" },
    { at: t.startedAt, title: "Trip started" },
    ...(t.status === "completed" ? [{ at: t.endedAt, title: "Trip finished", text: t.payment === "paid" ? `${euros(t.fare)} paid with a test card` : "The test card was declined" }] : []),
    ...(t.status === "cancelled" && !t.cancelledByStaff ? [{ at: t.endedAt, title: "Ride cancelled", text: "Nobody was charged" }] : []),
    ...(t.status === "unmatched" ? [{ at: t.endedAt, title: "No driver found" }] : []),
  ].filter((m) => m.at > 0);

/** The way on the map, with the car where it is now. */
export function RideMap({ ride, now, streets }: { ride: Staff.StaffRide; now: number; streets: Streets }): JSX.Element {
  const path = useMemo(() => streets.path(ride.from, ride.to), [ride.id]);
  const approach = useMemo(() => (ride.start && ride.status === "to_pickup" ? streets.path(ride.start, ride.from) : null), [ride.id, ride.status, ride.start?.lat]);
  const { car } = carNow(ride, now, approach, path);
  const pins: Pin[] = [
    { id: "from", kind: "from", label: `Pick-up: ${ride.from.label}`, lat: ride.from.lat, lng: ride.from.lng },
    { id: "to", kind: "to", label: `Drop-off: ${ride.to.label}`, lat: ride.to.lat, lng: ride.to.lng },
  ];
  if (car) pins.push({ id: "car", kind: "car", label: "The car", ...car });
  return <LiveMap pins={pins} path={path} approach={approach} fit={`${ride.id}${ride.status}`} />;
}

export function Fare({ ride }: { ride: Staff.StaffRide }): JSX.Element {
  const driver = ride.driverShare + ride.adjustment;
  const called = ride.status === "cancelled" || ride.status === "unmatched";
  const kept = ride.fare - ride.refunded - ride.creditUsed - driver;
  return (
    <section class="card">
      <h2>
        Money <Temp>Test payment</Temp>
      </h2>
      <dl class="sums">
        <div>
          <dt>
            {TIER_INFO[ride.tier].label}, {km(ride.distanceM)}, {mins(ride.durationS)}
          </dt>
          <dd>{euros(ride.fare)}</dd>
        </div>
        {ride.refunded > 0 && (
          <div>
            <dt>Given back</dt>
            <dd>−{euros(ride.refunded)}</dd>
          </div>
        )}
        {ride.creditUsed > 0 && (
          <div>
            <dt>Paid with credit</dt>
            <dd>−{euros(ride.creditUsed)}</dd>
          </div>
        )}
        {!called && (
          <>
            <div>
              <dt>
                Driver{ride.adjustment !== 0 && ` (${euros(ride.driverShare)} ${ride.adjustment > 0 ? "+" : "−"} ${euros(Math.abs(ride.adjustment))})`}
              </dt>
              <dd>−{euros(driver)}</dd>
            </div>
            <div class="total">
              <dt>Wayfare keeps</dt>
              <dd>{euros(kept).replace("-", "−")}</dd>
            </div>
          </>
        )}
      </dl>
      {ride.payment === "paid" && <p class="hint">Paid.{ride.paymentId && ` Payment ${ride.paymentId.slice(0, 8)}`}</p>}
      {ride.payment === "failed" && <p class="late">The card was declined. This fare is still open.</p>}
      {ride.payment === "none" && <p class="hint">{ride.status === "completed" ? "Collecting the fare." : "Nothing was charged."}</p>}
    </section>
  );
}

export function People({ ride }: { ride: Staff.StaffRide }): JSX.Element {
  return (
    <section class="card">
      <h2>People</h2>
      <dl class="who">
        <div>
          <dt>Rider</dt>
          <dd>
            {ride.rider.name} {ride.rider.simulated && !ride.sample && <Temp>Simulated</Temp>}
          </dd>
        </div>
        <div>
          <dt>Driver</dt>
          <dd>
            {ride.driver ? (
              <>
                {ride.driver.name} {ride.driver.simulated && !ride.sample && <Temp>Simulated</Temp>}
                <small>
                  {ride.driver.car}, {ride.driver.plate}
                </small>
              </>
            ) : (
              <span class="muted">Nobody yet</span>
            )}
          </dd>
        </div>
        {ride.stars > 0 && (
          <div>
            <dt>Rating</dt>
            <dd>
              <Stars value={ride.stars} />
              {ride.comment && <small>“{ride.comment}”</small>}
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}

export const givenOn = (r: Staff.StaffRide): number => r.refunded + Math.max(0, r.adjustment);

type Doing = "cancel" | "reassign" | "fare" | "refund" | "dispute" | null;
export function RidePage({ id, staff, streets }: { id: string; staff: StaffView; streets: Streets }): JSX.Element {
  const { data, error, act, reload } = useWork(id, () => get(`/staff/rides/${id}`, Staff.RideAnswer), 5000);
  const [doing, setDoing] = useState<Doing>(null);
  const [note, setNote] = useState("");
  const skew = useRef(0);
  if (data) skew.current = Math.max(skew.current, data.now - Date.now());
  const live = data !== null && ["to_pickup", "waiting", "on_trip"].includes(data.ride.status);
  const now = useClock(live, 200) + skew.current;
  if (!data) return <div class="sheet">{error ? <Problem text={error} retry={() => void reload()} /> : <Loading label="Opening the ride" />}</div>;
  const { ride, actions, disputes } = data;
  const may = (p: StaffView["may"][number]): boolean => staff.may.includes(p);
  const early = ["searching", "to_pickup", "waiting"].includes(ride.status);
  const active = early || ride.status === "on_trip";
  const stuck = actions.find((a) => a.state === "pending" && (a.toRider !== 0 || a.toDriver !== 0));
  const send = (path: string, body: unknown, schema: typeof Api.Done | typeof Staff.MoneyAnswer = Api.Done): Promise<void> => act(() => post(`/staff/rides/${id}/${path}`, schema, body));
  const close = (): void => setDoing(null);
  const addNote = (): void => {
    const reason = note.trim();
    if (reason.length < 3) return;
    setNote("");
    const line: Staff.ActionView = { id: "new", sample: false, kind: "note", state: "done", target: { kind: "ride", id, label: "" }, rideId: id, disputeId: "", role: staff.role, name: staff.name, before: "", after: "", reason, notice: "", toRider: 0, toDriver: 0, at: Date.now() + skew.current, decidedBy: "", decidedAt: 0, decision: "" };
    act(() => post(`/staff/rides/${id}/notes`, Api.Done, { reason, evidence: false }), (d) => ({ ...d, actions: [...d.actions, line] })).catch(() => setNote(reason));
  };
  return (
    <div class="sheet">
      <a class="up" href="#/rides">
        Rides
      </a>
      <header class="sheet-head">
        <Ref id={ride.id} />
        <h1>
          {ride.from.label} to {ride.to.label}
        </h1>
        <RideStatus status={ride.status} />
        {ride.sample && <Sample />}
      </header>
      <div class="row tools">
        {may("ride.refund") && ride.payment === "paid" && (
          <Button disabled={ride.left === 0} onClick={() => setDoing("refund")}>
            {ride.left === 0 ? "All given back" : "Refund"}
          </Button>
        )}
        {may("ride.correct_fare") && ride.payment === "paid" && ride.left > 0 && (
          <Button kind="quiet" onClick={() => setDoing("fare")}>
            Correct the fare
          </Button>
        )}
        {may("ride.reassign") && early && (
          <Button kind="quiet" onClick={() => setDoing("reassign")}>
            Change driver
          </Button>
        )}
        {may("ride.cancel") && active && (
          <Button kind="quiet" onClick={() => setDoing("cancel")}>
            Cancel ride
          </Button>
        )}
        {may("dispute.work") && !active && !disputes.some((d) => d.openedBy === "staff") && (
          <Button kind="quiet" onClick={() => setDoing("dispute")}>
            Open a dispute
          </Button>
        )}
      </div>
      {error && <Problem text={error} />}
      {stuck && may("ride.refund") && <Problem text="Money on this ride stopped half way." retry={() => void act(() => post(`/staff/actions/${stuck.id}/resume`, Api.Done)).catch(() => undefined)} />}
      <div class="split-page">
        <div class="split-main">
          <div class="ride-map">
            <RideMap ride={ride} now={now} streets={streets} />
          </div>
          <section class="card">
            <h2>What happened</h2>
            <Timeline moments={rideMoments(ride, actions.find((a) => a.kind === "reassign")?.before)} actions={actions} />
            {may("ride.note") && (
              <form
                class="composer"
                onSubmit={(e) => {
                  e.preventDefault();
                  addNote();
                }}
              >
                <label class="visually-hidden" for="note">
                  Internal note
                </label>
                <input id="note" placeholder="Add an internal note" autocomplete="off" maxLength={500} value={note} onInput={(e) => setNote(e.currentTarget.value)} />
                <Button type="submit" kind="quiet" disabled={note.trim().length < 3}>
                  Add note
                </Button>
              </form>
            )}
          </section>
        </div>
        <aside class="split-side">
          {disputes.length > 0 && (
            <section class="card">
              <h2>Disputes</h2>
              <ul class="case-links">
                {disputes.map((d) => (
                  <li key={d.id}>
                    <a href={`#/disputes/${d.id}`}>{REASON_WORDS[d.reason]}</a>
                    <CaseStatus status={d.status} />
                    <p>{d.opener}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Fare ride={ride} />
          <People ride={ride} />
        </aside>
      </div>
      {doing === "refund" && (
        <GiveMoney
          title="Refund this ride"
          submit="Give the money back"
          left={ride.left}
          driverHas={ride.driverShare + ride.adjustment}
          given={givenOn(ride)}
          hasDriver={ride.driver !== null}
          staff={staff}
          about="rider"
          onClose={close}
          send={(ask) => send("refund", ask, Staff.MoneyAnswer)}
        />
      )}
      {doing === "fare" && (
        <Ask
          title="Correct the fare"
          submit="Set the new fare"
          onClose={close}
          send={async (d) => {
            const fare = parseEuros(d["fare"] ?? "");
            if (fare === null) throw new Refused("Write the fare like 9.50.");
            if (fare >= ride.left) throw new Refused(`A fare can only go down. It is ${euros(ride.left)} now.`);
            await send("fare", { fare, reason: d["reason"], notice: d["notice"] }, Staff.MoneyAnswer);
          }}
        >
          <div class="field">
            <label for="fare">New fare, in euros</label>
            <input id="fare" name="fare" inputMode="decimal" autocomplete="off" required aria-describedby="fare-hint" />
            <p class="hint" id="fare-hint">
              Now {euros(ride.fare - ride.refunded)}. The difference goes back to the rider, and the driver's share follows.
              {!may("refund.approve") && ` More than ${euros(staff.refundLimit)} needs a manager.`}
            </p>
          </div>
          <Reason />
          <Notice to="the rider and driver" value="We looked at this ride again and corrected its fare." />
        </Ask>
      )}
      {doing === "cancel" && (
        <Ask title="Cancel this ride" submit="Cancel the ride" onClose={close} send={(d) => send("cancel", d)}>
          <p>The rider is not charged, and both people see your message.</p>
          <Reason />
          <Notice to="the rider and driver" value="We had to cancel this ride. You were not charged." />
        </Ask>
      )}
      {doing === "reassign" && <Reassign id={id} onClose={close} send={(body) => send("reassign", body)} />}
      {doing === "dispute" && (
        <Ask
          title="Open a dispute"
          submit="Open it"
          onClose={close}
          send={async (d) => {
            const { id: made } = await post(`/staff/rides/${id}/disputes`, Staff.OpenedAnswer, d);
            location.hash = `#/disputes/${made}`;
          }}
        >
          <Choice name="reason" label="What is it about?" options={DisputeReason.options.map((r) => [r, REASON_WORDS[r]])} />
          <Choice name="priority" label="Priority" value="normal" options={Priority.options.map((p) => [p, PRIORITY_WORDS[p]])} />
          <div class="field">
            <label for="summary">What happened?</label>
            <textarea id="summary" name="summary" rows={3} required minLength={5} maxLength={500} />
          </div>
        </Ask>
      )}
    </div>
  );
}

export const Choice = ({ name, label, options, value }: { name: string; label: string; options: [string, string][]; value?: string }): JSX.Element => (
  <div class="field">
    <label for={`c-${name}`}>{label}</label>
    <select id={`c-${name}`} name={name} defaultValue={value ?? options[0]?.[0] ?? ""}>
      {options.map(([v, word]) => (
        <option key={v} value={v} selected={v === value}>
          {word}
        </option>
      ))}
    </select>
  </div>
);

function Reassign({ id, onClose, send }: { id: string; onClose: () => void; send: (body: unknown) => Promise<void> }): JSX.Element {
  const free = useLoaded(async () => (await get(`/staff/rides/${id}/drivers`, Staff.DriversAnswer)).drivers);
  return (
    <Ask title="Change the driver" submit="Give them the ride" onClose={onClose} send={(d) => {
      if (!d["driverId"]) throw new Refused("Choose a driver first.");
      return send(d);
    }}>
      {free.error && <Problem text={free.error} retry={() => void free.reload()} />}
      {!free.data && !free.error && <Loading label="Looking for free drivers" />}
      {free.data?.length === 0 && <p>No driver who is online can take this ride.</p>}
      {free.data && free.data.length > 0 && (
        <Choice name="driverId" label="Driver" options={free.data.slice(0, 20).map((d) => [d.id, `${d.name}, ${d.car} (${TIER_INFO[d.tier].label})`])} />
      )}
      <Reason />
      <Notice to="the rider" value="We have found you another driver. Your fare stays the same." />
    </Ask>
  );
}

export const RideFacts = ({ ride, now, streets }: { ride: Staff.StaffRide; now: number; streets: Streets }): JSX.Element => (
  <section class="card">
    <h2>
      <a href={`#/rides/${ride.id}`}>
        <Ref id={ride.id} />
      </a>
      <RideStatus status={ride.status} />
    </h2>
    <div class="ride-map">
      <RideMap ride={ride} now={now} streets={streets} />
    </div>
    <TripLine trip={ride} />
    <p class="hint">{when(ride.requestedAt)}</p>
  </section>
);
