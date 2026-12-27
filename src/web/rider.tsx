import type { JSX } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { PACE, SIMULATED_AFTER_MS, legMs } from "../core/trip";
import * as Api from "../shared/api";
import { TIERS, TIER_INFO, type Tier } from "../shared/fares";
import type { LatLng } from "../shared/geo";
import { ApiError, get, post, sentence } from "./api";
import { CasePanel } from "./case";
import { useClock, useLoaded, usePolling, useWork } from "./hooks";
import { LiveMap, type Pin } from "./map";
import { PlaceField, type Spot } from "./place-field";
import { pointAlong, type Path, type Streets } from "./streets";
import { Button, DemoButtons, Dialog, Empty, Icon, Loading, Problem, STATUS_WORDS, Stars, Temp, TripLine, euros, km, mins, useTopOn, when } from "./ui";

const PLAN = "wayfare-plan";
export const keepPlan = (from: Spot, to: Spot, tier: Tier): void => sessionStorage.setItem(PLAN, JSON.stringify({ from, to, tier }));
function takePlan(): { from: Spot; to: Spot; tier: Tier } | null {
  const kept = Api.TripInput.pick({ from: true, to: true, tier: true }).safeParse(JSON.parse(sessionStorage.getItem(PLAN) ?? "null"));
  sessionStorage.removeItem(PLAN);
  return kept.success ? kept.data : null;
}

const over = (s: Api.TripView["status"]): boolean => s === "completed" || s === "cancelled" || s === "unmatched";

/** Asks for a fare whenever both ends are known. */
export function useQuote(from: Spot | null, to: Spot | null): { quote: Api.QuoteView | null; error: string; busy: boolean; retry: () => void } {
  const [state, set] = useState<{ quote: Api.QuoteView | null; error: string; busy: boolean }>({ quote: null, error: "", busy: false });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!from || !to) return set({ quote: null, error: "", busy: false });
    let stale = false;
    set({ quote: null, error: "", busy: true });
    post("/quote", Api.QuoteView, { from: { lat: from.lat, lng: from.lng }, to: { lat: to.lat, lng: to.lng } }).then(
      (quote) => !stale && set({ quote, error: "", busy: false }),
      (err: unknown) => !stale && set({ quote: null, error: sentence(err), busy: false }),
    );
    return () => {
      stale = true;
    };
  }, [from, to, tries]);
  return { ...state, retry: () => setTries((n) => n + 1) };
}

export function TierPicker({ quote, value, onChange }: { quote: Api.QuoteView | null; value: Tier; onChange: (t: Tier) => void }): JSX.Element {
  return (
    <fieldset class="tiers">
      <legend>Ride type</legend>
      {TIERS.map((t) => (
        <label key={t}>
          <input type="radio" name="tier" value={t} checked={value === t} onChange={() => onChange(t)} />
          <span class="tier-name">{TIER_INFO[t].label}</span>
          <span class="tier-line">
            {TIER_INFO[t].line}, {TIER_INFO[t].seats} seats
          </span>
          <span class="tier-fare">{quote ? euros(quote.fares[t]) : <i class="shimmer" />}</span>
        </label>
      ))}
    </fieldset>
  );
}

export function RiderApp({ me, streets }: { me: Api.MeView; streets: Streets }): JSX.Element {
  const [plan] = useState(takePlan);
  const [from, setFrom] = useState<Spot | null>(plan?.from ?? null);
  const [to, setTo] = useState<Spot | null>(plan?.to ?? null);
  const [tier, setTier] = useState<Tier>(plan?.tier ?? "go");
  const [card, setCard] = useState<"approved" | "declined">("approved");
  const [trip, setTrip] = useState<Api.TripView | null>(null);
  const [checked, setChecked] = useState(!me.demo);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  const [door, setDoor] = useState(false);
  const [tapTarget, setTapTarget] = useState<"from" | "to">("from");
  const skew = useRef(0);
  const { quote, error: quoteError, busy: quoting, retry } = useQuote(from, to);

  const show = (a: Api.TripAnswer): void => {
    skew.current = a.now - Date.now();
    setTrip(a.trip);
  };
  usePolling(
    async () => {
      try {
        const answer = trip ? await get(`/trips/${trip.id}`, Api.TripAnswer) : await get("/trip", Api.TripAnswer);
        show(answer);
        setChecked(true);
        setError("");
      } catch (err) {
        setError(sentence(err));
      }
    },
    !me.demo || asking || (checked && !trip) ? null : trip?.status === "searching" ? 2000 : trip && over(trip.status) ? 5000 : 3000,
  );

  const request = async (): Promise<void> => {
    if (!from || !to || !quote || asking) return;
    if (!me.demo) return setDoor(true);
    setAsking(true);
    setError("");
    try {
      show(await post("/trips", Api.TripAnswer, { requestKey: crypto.randomUUID(), from, to, tier, card }));
    } catch (err) {
      setError(sentence(err));
    } finally {
      setAsking(false);
    }
  };
  const act = async (path: string, body: unknown, guess?: Partial<Api.TripView>): Promise<void> => {
    if (!trip) return;
    const before = trip;
    if (guess) setTrip({ ...trip, ...guess });
    setError("");
    try {
      show(await post(`/trips/${trip.id}/${path}`, Api.TripAnswer, body));
    } catch (err) {
      setTrip(before);
      setError(sentence(err));
      if (err instanceof ApiError && err.code === "conflict") show(await get(`/trips/${trip.id}`, Api.TripAnswer));
    }
  };
  const again = (): void => {
    setTrip(null);
    setTo(null);
    setTapTarget("to");
  };
  const pickOnMap = async (at: LatLng): Promise<void> => {
    if (trip || (from && to)) return;
    const set = tapTarget === "from" ? setFrom : setTo;
    setError("");
    try {
      const { place } = await get(`/places/at?lat=${at.lat.toFixed(5)}&lng=${at.lng.toFixed(5)}`, Api.Place);
      set({ label: place.name, lat: at.lat, lng: at.lng });
      setTapTarget("to");
    } catch (err) {
      setError(sentence(err));
    }
  };

  const [a, b] = trip ? [trip.from, trip.to] : [from, to];
  const path = useMemo(() => (a && b ? streets.path(a, b) : null), [streets, a?.lat, a?.lng, b?.lat, b?.lng]);
  const approach = useMemo(
    () => (trip?.start && trip.status === "to_pickup" ? streets.path(trip.start, trip.from) : null),
    [streets, trip?.id, trip?.status, trip?.start?.lat],
  );
  const now = useClock(trip !== null && !over(trip.status), 100) + skew.current;
  const live = trip ? carNow(trip, now, approach, path) : null;
  const pins: Pin[] = [];
  if (a) pins.push({ id: "from", kind: "from", label: `Pick-up: ${a.label}`, lat: a.lat, lng: a.lng });
  if (b) pins.push({ id: "to", kind: "to", label: `Drop-off: ${b.label}`, lat: b.lat, lng: b.lng });
  if (live?.car) pins.push({ id: "car", kind: "car", label: "Your car", ...live.car });

  const panelBox = useTopOn(`${trip?.id ?? ""}${trip?.status ?? ""}`);
  let panel: JSX.Element;
  if (!checked) panel = error ? <Problem text={error} /> : <Loading label="Looking for your trip" />;
  else if (trip) panel = <LiveTrip trip={trip} now={now} left={live?.left ?? 0} act={act} again={again} />;
  else
    panel = (
      <>
        <h1>Where to?</h1>
        <div class="ends">
          <PlaceField id="from" label="Pick-up" value={from} onPick={(s) => (setFrom(s), setTapTarget("to"))} onFocus={() => setTapTarget("from")} />
          <PlaceField id="to" label="Drop-off" value={to} onPick={setTo} onFocus={() => setTapTarget("to")} />
          <button
            type="button"
            class="icon-button swap"
            aria-label="Swap pick-up and drop-off"
            onClick={() => {
              setFrom(to);
              setTo(from);
            }}
          >
            <Icon name="swap" />
          </button>
        </div>
        {(!from || !to) && <p class="hint">Pick from the list, or tap the map to set the {tapTarget === "from" ? "pick-up" : "drop-off"}.</p>}
        {!from && !to && me.demo && <LastRide open={setTrip} />}
        {quoteError && <Problem text={quoteError} retry={retry} />}
        {(quoting || quote) && (
          <>
            <TierPicker quote={quote} value={tier} onChange={setTier} />
            {quote && (
              <p class="hint">
                About {km(quote.distanceM)} and {mins(quote.durationS)}. The fare is fixed before you go.
              </p>
            )}
            <fieldset class="cards">
              <legend>
                Pay with <Temp>Test payment</Temp>
              </legend>
              <label>
                <input type="radio" name="card" checked={card === "approved"} onChange={() => setCard("approved")} /> Test card that works
              </label>
              <label>
                <input type="radio" name="card" checked={card === "declined"} onChange={() => setCard("declined")} /> Test card that is declined
              </label>
            </fieldset>
            <Button onClick={() => void request()} disabled={!quote} busy={asking}>
              {asking ? "Requesting…" : `Request ${TIER_INFO[tier].label}${quote ? ` for ${euros(quote.fares[tier])}` : ""}`}
            </Button>
          </>
        )}
      </>
    );

  return (
    <div class="workspace">
      <LiveMap
        pins={pins}
        path={trip && trip.status === "to_pickup" ? null : path}
        approach={approach}
        fit={`${trip?.id ?? ""}${trip && !over(trip.status) ? trip.status : ""}${a?.lat ?? ""}${b?.lat ?? ""}`}
        onTap={(at) => void pickOnMap(at)}
      />
      <section class="panel" aria-label="Your ride" ref={panelBox}>
        {panel}
        {checked && error && <Problem text={error} />}
      </section>
      {door && from && to && (
        <Dialog title="Open the demo to ride" onClose={() => setDoor(false)}>
          <p>Rides here are a demonstration: the payment is a test and no real car comes. Your pick-up, drop-off and ride type stay as they are.</p>
          <div onClickCapture={() => keepPlan(from, to, tier)}>
            <DemoButtons roles={["rider"]} />
          </div>
        </Dialog>
      )}
    </div>
  );
}

/** The ride that just ended stays in reach, with whatever support wrote about it. */
function LastRide({ open }: { open: (trip: Api.TripView) => void }): JSX.Element | null {
  const { data } = useWork("last", () => get("/trips", Api.HistoryAnswer), 8000);
  const last = data?.trips.find((t) => over(t.status));
  const account = data && <AccountNotice account={data.account} />;
  if (!last) return account;
  return (
    <>
    {account}
    <section class="last-ride" aria-label="Your last ride">
      <header>
        <h2>Your last ride</h2>
        <b>{last.status === "completed" ? euros(last.fare - last.refunded) : last.cancelledByStaff ? "Cancelled by Wayfare" : STATUS_WORDS[last.status]}</b>
      </header>
      <TripLine trip={last} />
      {last.cancelNotice && <p class="told">{last.cancelNotice}</p>}
      <Button kind="quiet" onClick={() => open(last)}>
        See the receipt
      </Button>
      {last.status !== "unmatched" && <CasePanel key={last.id} tripId={last.id} party="rider" />}
    </section>
    </>
  );
}

/** What staff changed on the rider's account: credit to use, or a stop on new rides. */
function AccountNotice({ account: a }: { account: Api.AccountView }): JSX.Element | null {
  if (!a.suspended && a.credit === 0) return null;
  return (
    <>
      {a.suspended && (
        <section class="account account-stop" role="status">
          <h2>Your account is paused</h2>
          <p>{a.suspendNotice}</p>
        </section>
      )}
      {a.credit > 0 && (
        <section class="account" role="status">
          <h2>{euros(a.credit)} ride credit</h2>
          <p>{a.creditNotice || "Your next ride uses it first."}</p>
        </section>
      )}
    </>
  );
}

interface Live {
  car: (LatLng & { bearing: number }) | null;
  /** Seconds of street time left on this leg. */
  left: number;
}
/** Simulated cars follow the clock along the streets; people's cars are where they last reported. */
export function carNow(trip: Api.TripView, now: number, approach: Path | null, path: Path | null): Live {
  const leg = trip.status === "to_pickup" ? approach : path;
  if (!leg || over(trip.status) || trip.status === "searching") return { car: null, left: 0 };
  if (!trip.driver?.simulated) return { car: trip.car && { ...trip.car, bearing: 0 }, left: trip.status === "to_pickup" ? trip.approachS : trip.durationS };
  if (trip.status === "waiting") return { car: pointAlong(leg, 0), left: 0 };
  const [since, seconds] = trip.status === "to_pickup" ? [trip.acceptedAt, trip.approachS] : [trip.startedAt, trip.durationS];
  const done = Math.min(1, Math.max(0, (now - since) / legMs(seconds)));
  return { car: pointAlong(leg, leg.metres * done), left: seconds * (1 - done) };
}

interface LiveTripProps {
  trip: Api.TripView;
  now: number;
  left: number;
  act: (path: string, body: unknown, guess?: Partial<Api.TripView>) => Promise<void>;
  again: () => void;
}
function LiveTrip({ trip, now, left, act, again }: LiveTripProps): JSX.Element {
  const [sure, setSure] = useState(false);
  const simulated = trip.driver?.simulated ?? false;
  if (over(trip.status)) return <Receipt trip={trip} act={act} again={again} />;
  const words = {
    searching: "Asking drivers nearby",
    to_pickup: `Arriving in ${mins(left)}`,
    waiting: "Your car is here",
    on_trip: `${mins(left)} to go`,
  }[trip.status as "searching" | "to_pickup" | "waiting" | "on_trip"];
  const stage = ["searching", "to_pickup", "waiting", "on_trip"].indexOf(trip.status);
  return (
    <>
      <div class="plate" role="status">
        <p>{STATUS_WORDS[trip.status]}</p>
        <h1>{words}</h1>
        <div class="progress" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <i key={i} class={i < stage ? "done" : i === stage ? "now" : ""} />
          ))}
        </div>
      </div>
      {trip.status === "searching" && (
        <p class="hint">
          {now - trip.requestedAt < SIMULATED_AFTER_MS + 2000
            ? "The nearest driver is asked first."
            : "If nobody answers, a simulated driver takes the trip."}
        </p>
      )}
      {trip.driver && (
        <div class="driver-card">
          <div>
            <h2>{trip.driver.name}</h2>
            <p>{trip.driver.car}</p>
          </div>
          <span class="number-plate">{trip.driver.plate}</span>
        </div>
      )}
      {simulated && (
        <p class="hint">
          <Temp>Simulated</Temp> No real car is coming. It moves {PACE} times faster than the street.
        </p>
      )}
      <TripLine trip={trip} />
      <dl class="facts">
        <div>
          <dt>Fare</dt>
          <dd>{euros(trip.fare)}</dd>
        </div>
        <div>
          <dt>Ride</dt>
          <dd>{TIER_INFO[trip.tier].label}</dd>
        </div>
        <div>
          <dt>Distance</dt>
          <dd>{km(trip.distanceM)}</dd>
        </div>
      </dl>
      {trip.status !== "on_trip" &&
        (sure ? (
          <div class="row">
            <Button kind="main" onClick={() => setSure(false)}>
              Keep the ride
            </Button>
            <Button kind="quiet" onClick={() => void act("cancel", {}, { status: "cancelled", endedAt: now })}>
              Yes, cancel it
            </Button>
          </div>
        ) : (
          <Button kind="quiet" onClick={() => setSure(true)}>
            Cancel ride
          </Button>
        ))}
    </>
  );
}

export function Receipt({ trip, act, again }: Pick<LiveTripProps, "trip" | "act"> & { again?: () => void }): JSX.Element {
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState("");
  const [paying, setPaying] = useState(false);
  if (trip.status !== "completed")
    return (
      <>
        <div class="plate still">
          <p>{when(trip.endedAt || trip.requestedAt)}</p>
          <h1>{trip.status === "unmatched" ? "No driver found" : trip.cancelledByStaff ? "Wayfare cancelled this ride" : "Ride cancelled"}</h1>
        </div>
        <TripLine trip={trip} />
        {trip.cancelNotice && <p class="told">{trip.cancelNotice}</p>}
        <p class="hint">You were not charged.</p>
        {trip.status === "cancelled" && <CasePanel tripId={trip.id} party="rider" />}
        {again && <Button onClick={again}>Plan another ride</Button>}
      </>
    );
  return (
    <>
      <div class="plate still">
        <p>{when(trip.endedAt)}</p>
        <h1>You have arrived</h1>
      </div>
      {trip.payment === "failed" && (
        <>
          <Problem text="The test card was declined, so this fare is still open." />
          <Button
            busy={paying}
            onClick={() => {
              setPaying(true);
              void act("pay", { card: "approved" }).finally(() => setPaying(false));
            }}
          >
            {paying ? "Paying…" : "Pay with the card that works"}
          </Button>
        </>
      )}
      <TripLine trip={trip} />
      <div class="receipt">
        <h2>
          Receipt <Temp>Test payment</Temp>
        </h2>
        <dl>
          <div>
            <dt>
              {TIER_INFO[trip.tier].label}, {km(trip.distanceM)}, {mins(trip.durationS)}
            </dt>
            <dd>{euros(trip.fare)}</dd>
          </div>
          {trip.creditUsed > 0 && (
            <div>
              <dt>Paid with ride credit</dt>
              <dd>−{euros(trip.creditUsed)}</dd>
            </div>
          )}
          <div>
            <dt>Of this, your driver earns</dt>
            <dd>{euros(trip.driverShare)}</dd>
          </div>
          {trip.refunded > 0 && (
            <div class="given">
              <dt>Given back to you</dt>
              <dd>−{euros(trip.refunded)}</dd>
            </div>
          )}
          <div class="total">
            <dt>{trip.payment === "paid" ? "You paid" : "To pay"}</dt>
            <dd>{euros(trip.fare - trip.refunded)}</dd>
          </div>
        </dl>
        {trip.refundNotice && <p class="told">{trip.refundNotice}</p>}
        {trip.payment === "paid" && <p class="hint">Payment {trip.paymentId.slice(0, 8)}. No real money moved.</p>}
        {trip.payment === "none" && <p class="hint">Collecting the fare…</p>}
      </div>
      {trip.stars > 0 ? (
        <p class="rated">
          You gave this ride <Stars value={trip.stars} />
          {trip.comment && <span>“{trip.comment}”</span>}
        </p>
      ) : (
        <form
          class="rating"
          onSubmit={(e) => {
            e.preventDefault();
            if (stars > 0) void act("rating", { stars, comment }, { stars, comment });
          }}
        >
          <fieldset>
            <legend>How was the ride?</legend>
            {[1, 2, 3, 4, 5].map((n) => (
              <label key={n} class={n <= stars ? "on" : ""}>
                <input type="radio" name="stars" value={n} checked={stars === n} onChange={() => setStars(n)} />
                <span aria-hidden="true">★</span>
                <span class="visually-hidden">{n === 1 ? "1 star" : `${n} stars`}</span>
              </label>
            ))}
          </fieldset>
          {stars > 0 && (
            <>
              <div class="field">
                <label for="comment">Anything to add? (optional)</label>
                <input id="comment" maxLength={500} value={comment} onInput={(e) => setComment(e.currentTarget.value)} />
              </div>
              <Button type="submit" kind="quiet">
                Send rating
              </Button>
            </>
          )}
        </form>
      )}
      <CasePanel tripId={trip.id} party="rider" />
      {again && <Button onClick={again}>Plan another ride</Button>}
    </>
  );
}

export function TripsPage(): JSX.Element {
  const history = useLoaded(async () => (await get("/trips", Api.HistoryAnswer)).trips);
  const [open, setOpen] = useState<Api.TripView | null>(null);
  const act = async (path: string, body: unknown): Promise<void> => {
    if (!open) return;
    const { trip } = await post(`/trips/${open.id}/${path}`, Api.TripAnswer, body);
    if (!trip) return;
    setOpen(trip);
    history.set((history.data ?? []).map((t) => (t.id === trip.id ? trip : t)));
  };
  const [error, setError] = useState("");
  usePolling(
    async () => {
      if (!open) return;
      const { trip } = await get(`/trips/${open.id}`, Api.TripAnswer);
      if (trip) setOpen((now) => (now?.id === trip.id ? trip : now));
    },
    open ? 6000 : null,
  );
  return (
    <div class="page-column">
      <h1>Your trips</h1>
      {history.error && <Problem text={history.error} retry={() => void history.reload()} />}
      {!history.data && !history.error && <Loading label="Loading your trips" />}
      {history.data?.length === 0 && (
        <Empty title="No trips yet">
          <p>Finished and cancelled rides are kept here with their receipts.</p>
          <a class="button main" href="/app">
            Plan a ride
          </a>
        </Empty>
      )}
      <ul class="trip-list">
        {history.data?.map((t) => (
          <li key={t.id}>
            <button type="button" onClick={() => (setError(""), setOpen(t))}>
              <span class="trip-when">{when(t.requestedAt)}</span>
              <TripLine trip={t} />
              <span class="trip-fare">
                {t.status === "completed" ? euros(t.fare - t.refunded) : STATUS_WORDS[t.status]}
                {t.refunded > 0 && <small>{euros(t.refunded)} given back</small>}
                {t.payment === "failed" && <em>Not paid</em>}
                {t.stars > 0 && <Stars value={t.stars} />}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {open && (
        <Dialog title="Trip" onClose={() => setOpen(null)}>
          <Receipt trip={open} act={(p, b) => act(p, b).catch((err: unknown) => setError(sentence(err)))} />
          {error && <Problem text={error} />}
        </Dialog>
      )}
    </div>
  );
}
