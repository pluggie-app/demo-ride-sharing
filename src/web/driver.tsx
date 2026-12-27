import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { OFFER_MS, PACE, legMs } from "../core/trip";
import * as Api from "../shared/api";
import { TIER_INFO } from "../shared/fares";
import { inServiceArea, type LatLng } from "../shared/geo";
import { PLACES } from "../shared/places";
import { get, post, sentence } from "./api";
import { CasePanel } from "./case";
import { useClock, useLoaded, usePolling } from "./hooks";
import { LiveMap, type Pin } from "./map";
import { PlaceField, type Spot } from "./place-field";
import { pointAlong, stepAt, type Path, type Streets, type Turn } from "./streets";
import { Button, Empty, Icon, Dialog, Loading, Problem, Stars, Temp, TripLine, euros, km, mins, useTopOn, when } from "./ui";

export function DriverApp({ me, streets }: { me: Api.MeView; streets: Streets }): JSX.Element {
  if (!me.driver)
    return (
      <div class="page-column narrow">
        <h1>This demo visit has been cleared</h1>
        <p>Leave it from the yellow bar, then open a new one.</p>
      </div>
    );
  return <Shift first={me.driver} streets={streets} />;
}

const TURN_WORDS: Record<Turn, string> = {
  start: "Head off",
  straight: "Go on",
  left: "Turn left",
  right: "Turn right",
  "slight-left": "Keep left",
  "slight-right": "Keep right",
  back: "Turn around",
  arrive: "Arrive",
};
const CASINO: Spot = (() => {
  const p = PLACES.find((x) => x.id === "casino");
  if (!p) throw new Error("no casino");
  return { label: p.name, lat: p.lat, lng: p.lng };
})();

type Step = "arrive" | "start" | "complete";

function Shift({ first, streets }: { first: Api.DriverView; streets: Streets }): JSX.Element {
  const [day, setDay] = useState<Api.DriverAnswer>({ now: Date.now(), driver: first, trip: null, ended: null });
  const [tab, setTab] = useState<"drive" | "earnings">("drive");
  const [stand, setStand] = useState<Spot>(CASINO);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [seenEnd, setSeenEnd] = useState("");
  const [gps, setGps] = useState<LatLng | null>(null);
  const [useGps, setUseGps] = useState(false);
  const skew = useRef(0);
  const sent = useRef(0);
  const { driver, trip } = day;
  const driving = trip !== null && trip.status !== "searching";

  const load = async (): Promise<void> => {
    try {
      const answer = await get("/driver", Api.DriverAnswer);
      skew.current = answer.now - Date.now();
      if (!acting.current) setDay(answer);
      setError("");
    } catch (err) {
      setError(sentence(err));
    }
  };
  const acting = useRef(false);
  usePolling(load, driver.online || driving ? 2500 : 20_000);

  const act = async (work: () => Promise<unknown>, guess: Partial<Api.DriverAnswer>): Promise<void> => {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    setError("");
    const before = day;
    setDay({ ...day, ...guess });
    try {
      await work();
      acting.current = false;
      await load();
    } catch (err) {
      acting.current = false;
      setDay(before);
      await load();
      setError(sentence(err));
    } finally {
      setBusy(false);
    }
  };
  const online = (on: boolean): void =>
    void act(() => post("/driver/online", Api.DriverView, { at: on ? (useGps && gps ? gps : { lat: stand.lat, lng: stand.lng }) : null }), {
      driver: { ...driver, online: on, at: on ? stand : driver.at },
    });

  useEffect(() => {
    if (!useGps) return setGps(null);
    const id = navigator.geolocation.watchPosition(
      ({ coords }) => {
        const at = { lat: coords.latitude, lng: coords.longitude };
        if (inServiceArea(at)) return setGps(at);
        setUseGps(false);
        setError("You are outside Monaco, so your position cannot be used. Choose a waiting place instead.");
      },
      () => {
        setUseGps(false);
        setError("Your browser did not share your position. Choose a waiting place instead.");
      },
      { enableHighAccuracy: true },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [useGps]);

  // The drive
  const now = useClock(trip !== null, 100) + skew.current;
  const leg = useMemo(() => {
    if (!trip || trip.status === "searching") return null;
    if (trip.status === "to_pickup") return trip.start ? streets.path(trip.start, trip.from) : null;
    return streets.path(trip.from, trip.to);
  }, [streets, trip?.id, trip?.status]);
  const offered = useMemo(() => (trip?.status === "searching" ? streets.path(trip.from, trip.to) : null), [streets, trip?.id, trip?.status]);
  const done = trip && leg ? progress(trip, now) : 0;
  const here = leg && trip ? (useGps && gps ? { ...gps, bearing: 0 } : pointAlong(leg, trip.status === "waiting" ? 0 : leg.metres * done)) : null;

  useEffect(() => {
    if (!trip || !here || (trip.status !== "to_pickup" && trip.status !== "on_trip") || Date.now() - sent.current < 5500) return;
    sent.current = Date.now();
    post(`/driver/trips/${trip.id}/position`, Api.Done, { at: { lat: here.lat, lng: here.lng } }).catch((err: unknown) => console.warn(err));
  }, [now]);

  const step = (name: Step, status: Api.TripView["status"], stamp: Partial<Api.TripView>): void => {
    if (!trip) return;
    void act(() => post(`/driver/trips/${trip.id}/${name}`, Api.TripAnswer), { trip: { ...trip, status, ...stamp } });
  };

  const pins: Pin[] = [];
  if (trip) {
    pins.push({ id: "from", kind: "from", label: `Pick-up: ${trip.from.label}`, lat: trip.from.lat, lng: trip.from.lng });
    pins.push({ id: "to", kind: "to", label: `Drop-off: ${trip.to.label}`, lat: trip.to.lat, lng: trip.to.lng });
  }
  const parked = driver.at ?? stand;
  if (here) pins.push({ id: "car", kind: "car", label: "Your car", ...here });
  else if (driver.online) pins.push({ id: "car", kind: "car", label: "Your car", lat: parked.lat, lng: parked.lng });

  const ended = day.ended && (day.ended.status === "completed" || day.ended.cancelledByStaff) && day.ended.id !== seenEnd && now - day.ended.endedAt < 120_000 ? day.ended : null;
  const panel = useTopOn(`${tab}${driver.online}${trip?.id ?? ""}${trip?.status ?? ""}`);
  let body: JSX.Element;
  if (tab === "earnings") body = <Earnings />;
  else if (trip?.status === "searching")
    body = (
      <Offer
        trip={trip}
        now={now}
        busy={busy}
        accept={() => void act(() => post(`/driver/trips/${trip.id}/accept`, Api.TripAnswer), {})}
        decline={() => void act(() => post(`/driver/trips/${trip.id}/decline`, Api.Done), { trip: null })}
      />
    );
  else if (trip && leg) body = <Drive trip={trip} leg={leg} done={done} busy={busy} step={step} gps={useGps} />;
  else if (ended?.status === "cancelled")
    body = (
      <>
        <div class="plate still">
          <p>Ride cancelled</p>
          <h1>Support cancelled this ride</h1>
        </div>
        <TripLine trip={ended} />
        {ended.cancelNotice && <p class="told">{ended.cancelNotice}</p>}
        <Button onClick={() => setSeenEnd(ended.id)}>Next trip</Button>
      </>
    );
  else if (ended)
    body = (
      <>
        <div class="plate still">
          <p>Trip finished</p>
          <h1>{euros(ended.driverShare + ended.driverAdjustment)} earned</h1>
        </div>
        <TripLine trip={ended} />
        <p class="hint">
          <Temp>Test payment</Temp> {euros(ended.fare)} fare, {euros(ended.fare - ended.driverShare)} kept by Wayfare.
        </p>
        <Button onClick={() => setSeenEnd(ended.id)}>Next trip</Button>
        <CasePanel tripId={ended.id} party="driver" />
      </>
    );
  else if (driver.online)
    body = (
      <>
        <div class="plate" role="status">
          <p>You are online</p>
          <h1>Waiting for a request</h1>
        </div>
        <p class="hint">Offers appear here. You have {OFFER_MS / 1000} seconds to answer each one.</p>
        <Button kind="quiet" busy={busy} onClick={() => online(false)}>
          Go offline
        </Button>
      </>
    );
  else
    body = (
      <>
        {driver.suspended && (
          <section class="account account-stop" role="status">
            <h2>Your account is paused</h2>
            <p>{driver.suspendNotice}</p>
          </section>
        )}
        <h1>{driver.suspended ? "No new rides for now" : "Ready to drive?"}</h1>
        {!useGps && <PlaceField id="stand" label="Where you wait" value={stand} onPick={setStand} />}
        <label class="check">
          <input type="checkbox" checked={useGps} onChange={(e) => setUseGps(e.currentTarget.checked)} /> Use this device's position
        </label>
        <Button busy={busy} disabled={driver.suspended || (useGps && !gps)} onClick={() => online(true)}>
          {useGps && !gps ? "Finding you…" : "Go online"}
        </Button>
        <dl class="facts">
          <div>
            <dt>Car</dt>
            <dd>{driver.car}</dd>
          </div>
          <div>
            <dt>Plate</dt>
            <dd>{driver.plate}</dd>
          </div>
          <div>
            <dt>Rating</dt>
            <dd>{driver.rating === null ? "None yet" : <Stars value={driver.rating} />}</dd>
          </div>
        </dl>
      </>
    );

  return (
    <div class="workspace">
      <LiveMap
        pins={pins}
        path={trip?.status === "to_pickup" ? null : (offered ?? leg)}
        approach={trip?.status === "to_pickup" ? leg : null}
        fit={`${trip?.id ?? ""}${trip?.status ?? ""}${driver.online}${trip ? "" : parked.lat}`}
      />
      <section class="panel" aria-label="Your shift" ref={panel}>
        <div class="tabs" role="group" aria-label="Show">
          <button type="button" aria-pressed={tab === "drive"} onClick={() => setTab("drive")}>
            Drive
          </button>
          <button type="button" aria-pressed={tab === "earnings"} onClick={() => setTab("earnings")}>
            Earnings
          </button>
        </div>
        {body}
        {error && <Problem text={error} />}
      </section>
    </div>
  );
}

function progress(trip: Api.TripView, now: number): number {
  const [since, seconds] = trip.status === "to_pickup" ? [trip.acceptedAt, trip.approachS] : [trip.startedAt, trip.durationS];
  return since === 0 ? 0 : Math.min(1, Math.max(0, (now - since) / legMs(seconds)));
}

interface OfferProps {
  trip: Api.TripView;
  now: number;
  busy: boolean;
  accept: () => void;
  decline: () => void;
}
function Offer({ trip, now, busy, accept, decline }: OfferProps): JSX.Element {
  const left = Math.max(0, trip.offerExpiresAt - now);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), [trip.id]);
  return (
    <div class="offer">
      <div class="plate">
        <p>New request</p>
        <h1 ref={heading} tabIndex={-1}>
          You earn {euros(trip.driverShare)}
        </h1>
        <div class="countdown" style={{ "--left": left / OFFER_MS }}>
          <i />
        </div>
        <p>
          <span class="tabular">{Math.ceil(left / 1000)}</span> s to answer
        </p>
      </div>
      <TripLine trip={trip} />
      <p class="hint">
        {TIER_INFO[trip.tier].label}, {km(trip.distanceM)}, {mins(trip.durationS)}. {trip.rider.simulated ? <Temp>Simulated rider</Temp> : trip.rider.name}
      </p>
      <div class="row">
        <Button onClick={accept} disabled={busy || left === 0}>
          Accept
        </Button>
        <Button kind="quiet" onClick={decline} disabled={busy || left === 0}>
          Decline
        </Button>
      </div>
    </div>
  );
}

interface DriveProps {
  trip: Api.TripView;
  leg: Path;
  done: number;
  busy: boolean;
  gps: boolean;
  step: (name: Step, status: Api.TripView["status"], stamp: Partial<Api.TripView>) => void;
}
function Drive({ trip, leg, done, busy, gps, step }: DriveProps): JSX.Element {
  const { step: next, inMetres } = stepAt(leg, leg.metres * done);
  const goal = trip.status === "to_pickup" ? trip.from.label : trip.to.label;
  const moving = trip.status !== "waiting";
  const coming = leg.steps.slice(leg.steps.indexOf(next) + 1);
  return (
    <>
      {moving ? (
        <div class="plate turn" role="status">
          <Icon name={next.turn} />
          <div>
            <p>{inMetres < 15 ? "Now" : `In ${km(inMetres)}`}</p>
            <h1>{next.turn === "arrive" ? goal : next.street || TURN_WORDS[next.turn]}</h1>
            <p>{next.turn === "arrive" ? "You are nearly there" : TURN_WORDS[next.turn]}</p>
          </div>
        </div>
      ) : (
        <div class="plate" role="status">
          <p>At the pick-up</p>
          <h1>{trip.rider.name}</h1>
        </div>
      )}
      <p class="hint">
        {moving ? `To ${goal}. ` : `Going to ${trip.to.label}. `}
        {moving && !gps && <Temp>Simulated drive</Temp>} {moving && !gps && `${PACE} times street speed.`}
      </p>
      {trip.status === "to_pickup" && (
        <Button kind={done > 0.95 || gps ? "main" : "quiet"} busy={busy} onClick={() => step("arrive", "waiting", { arrivedAt: Date.now() })}>
          I am at the pick-up
        </Button>
      )}
      {trip.status === "waiting" && (
        <Button busy={busy} onClick={() => step("start", "on_trip", { startedAt: Date.now() })}>
          Start the trip
        </Button>
      )}
      {trip.status === "on_trip" && (
        <Button kind={done > 0.95 || gps ? "main" : "quiet"} busy={busy} onClick={() => step("complete", "completed", { endedAt: Date.now() })}>
          Finish the trip
        </Button>
      )}
      {moving && coming.length > 0 && (
        <details class="steps">
          <summary>Next turns</summary>
          <ol>
            {coming.map((s) => (
              <li key={s.fromM}>
                <Icon name={s.turn} />
                <span>{s.turn === "arrive" ? goal : `${TURN_WORDS[s.turn]}${s.street ? `, ${s.street}` : ""}`}</span>
                {s.metres > 0 && <span class="tabular">{km(s.metres)}</span>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </>
  );
}

function Earnings(): JSX.Element {
  const books = useLoaded(() => get("/driver/earnings", Api.EarningsAnswer));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState("");
  usePolling(async () => {
    if (books.data && !busy) await books.reload();
  }, 8000);
  const e = books.data;
  const shown = e?.trips.find((t) => t.id === open);
  if (books.error) return <Problem text={books.error} retry={() => void books.reload()} />;
  if (!e) return <Loading label="Loading your earnings" />;
  const ask = async (): Promise<void> => {
    setBusy(true);
    setError("");
    books.set({ ...e, owed: 0, requested: e.requested + e.owed });
    try {
      await post("/driver/payouts", Api.Done);
    } catch (err) {
      setError(sentence(err));
    }
    await books.reload();
    setBusy(false);
  };
  return (
    <>
      <div class="plate still">
        <p>Ready to be paid out</p>
        <h1>{euros(e.owed)}</h1>
      </div>
      {e.requested > 0 && <p>{euros(e.requested)} is waiting for finance to pay it.</p>}
      <Button busy={busy} disabled={e.owed <= 0 || e.requested > 0} onClick={() => void ask()}>
        Ask for a payout
      </Button>
      <p class="hint">
        <Temp>Test payment</Temp> These amounts are booked, but no real money moves.
      </p>
      {error && <Problem text={error} />}
      {e.trips.length === 0 ? (
        <Empty title="No finished trips yet">
          <p>Each trip adds your share here as soon as the rider has paid.</p>
        </Empty>
      ) : (
        <>
          <h2>Trips</h2>
          <ul class="ledger">
            {e.trips.map((t) => (
              <li key={t.id}>
                <span>
                  <button type="button" class="link" onClick={() => setOpen(t.id)}>
                    {t.from.label} to {t.to.label}
                  </button>
                  <small>
                    {when(t.endedAt)}
                    {t.payment !== "paid" && ", fare not paid yet"}
                    {t.driverAdjustment !== 0 && `, ${t.driverAdjustment > 0 ? "+" : "−"}${euros(Math.abs(t.driverAdjustment))} by support`}
                  </small>
                </span>
                <b>{euros(t.driverShare + t.driverAdjustment)}</b>
              </li>
            ))}
          </ul>
        </>
      )}
      {e.payouts.length > 0 && (
        <>
          <h2>Payouts</h2>
          <ul class="ledger">
            {e.payouts.map((p) => (
              <li key={p.id}>
                <span>
                  {p.status === "paid" ? "Paid" : "Asked for"}
                  <small>{when(p.paidAt || p.requestedAt)}</small>
                </span>
                <b>{euros(p.amount)}</b>
              </li>
            ))}
          </ul>
        </>
      )}
      {shown && (
        <Dialog title="Trip" onClose={() => setOpen("")}>
          <TripLine trip={shown} />
          <dl class="sums">
            <div>
              <dt>Fare</dt>
              <dd>{euros(shown.fare)}</dd>
            </div>
            <div>
              <dt>Your share</dt>
              <dd>{euros(shown.driverShare)}</dd>
            </div>
            {shown.driverAdjustment !== 0 && (
              <div>
                <dt>Changed by support</dt>
                <dd>
                  {shown.driverAdjustment > 0 ? "+" : "−"}
                  {euros(Math.abs(shown.driverAdjustment))}
                </dd>
              </div>
            )}
            <div class="total">
              <dt>You earned</dt>
              <dd>{euros(shown.driverShare + shown.driverAdjustment)}</dd>
            </div>
          </dl>
          {shown.adjustmentNotice && <p class="told">{shown.adjustmentNotice}</p>}
          <CasePanel tripId={shown.id} party="driver" />
        </Dialog>
      )}
    </>
  );
}
