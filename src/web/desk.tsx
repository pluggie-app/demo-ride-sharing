import type { JSX } from "preact";
import { useMemo, useRef, useState } from "preact/hooks";
import * as Api from "../shared/api";
import { TIER_INFO } from "../shared/fares";
import { get, post, sentence } from "./api";
import { useClock, usePolling } from "./hooks";
import { LiveMap, type Pin } from "./map";
import { carNow } from "./rider";
import type { Streets } from "./streets";
import { Button, Empty, Loading, Problem, STATUS_WORDS, Stars, Temp, TripLine, euros, when } from "./ui";

type Tab = "trips" | "drivers" | "payouts" | "messages";
const moving = (t: Api.TripView): boolean => ["searching", "to_pickup", "waiting", "on_trip"].includes(t.status);

export function DeskApp({ me, streets }: { me: Api.MeView; streets: Streets }): JSX.Element {
  const [desk, setDesk] = useState<Api.DeskAnswer | null>(null);
  const [tab, setTab] = useState<Tab>("trips");
  const [error, setError] = useState("");
  const skew = useRef(0);
  const acting = useRef(0);
  const load = async (): Promise<void> => {
    try {
      const answer = await get("/desk", Api.DeskAnswer);
      skew.current = answer.now - Date.now();
      if (acting.current === 0) setDesk(answer);
      setError("");
    } catch (err) {
      setError(sentence(err));
    }
  };
  usePolling(load, 4000);

  const act = async (path: string, body: unknown, guess: Api.DeskAnswer): Promise<void> => {
    const before = desk;
    acting.current++;
    setDesk(guess);
    try {
      await post(path, Api.Done, body);
      acting.current--;
    } catch (err) {
      acting.current--;
      setDesk(before);
      setError(sentence(err));
      return;
    }
    await load();
  };

  const live = useMemo(() => desk?.trips.filter(moving) ?? [], [desk]);
  const now = useClock(live.length > 0, 200) + skew.current;
  const legs = useMemo(
    () => new Map(live.map((t) => [t.id, { approach: t.start ? streets.path(t.start, t.from) : null, path: streets.path(t.from, t.to) }])),
    [live.map((t) => t.id + String(t.start?.lat)).join()],
  );
  const pins: Pin[] = [];
  for (const t of live) {
    pins.push({ id: `${t.id}-to`, kind: "to", label: `Drop-off: ${t.to.label}`, lat: t.to.lat, lng: t.to.lng });
    const leg = legs.get(t.id);
    const { car } = carNow(t, now, leg?.approach ?? null, leg?.path ?? null);
    if (car) pins.push({ id: t.id, kind: "car", label: `Car of ${t.driver?.name ?? "the driver"}`, ...car });
    else pins.push({ id: `${t.id}-from`, kind: "from", label: `Pick-up: ${t.from.label}`, lat: t.from.lat, lng: t.from.lng });
  }
  for (const d of desk?.drivers ?? [])
    if (d.online && d.at && !live.some((t) => t.driver?.plate === d.plate)) pins.push({ id: d.id, kind: "idle", label: `${d.name}, free`, lat: d.at.lat, lng: d.at.lng });

  if (!desk) return <div class="page-column">{error ? <Problem text={error} retry={() => void load()} /> : <Loading label="Opening the desk" />}</div>;

  const pending = desk.drivers.filter((d) => d.status === "pending");
  const asked = desk.payouts.filter((p) => p.status === "requested");
  const unread = desk.messages.filter((m) => !m.done);
  const past = desk.trips.filter((t) => !moving(t));
  const tabs: [Tab, string, number][] = [
    ["trips", "Trips", live.length],
    ["drivers", "Drivers", pending.length],
    ["payouts", "Payouts", asked.length],
    ["messages", "Messages", unread.length],
  ];
  const decide = (id: string, approve: boolean): void =>
    void act(`/desk/drivers/${id}`, { approve }, { ...desk, drivers: desk.drivers.map((d) => (d.id === id ? { ...d, status: approve ? "approved" : "declined" } : d)) });

  return (
    <div class="workspace desk">
      <LiveMap pins={pins} fit={live.map((t) => t.id).join()} />
      <section class="panel" aria-label="Operator desk">
        <h1 class="visually-hidden">Operator desk</h1>
        <div class="tabs" role="group" aria-label="Show">
          {tabs.map(([id, label, n]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
              {label}
              {n > 0 && <span class="count">{n}</span>}
            </button>
          ))}
        </div>
        {error && <Problem text={error} />}

        {tab === "trips" && (
          <>
            <h2>Live now</h2>
            {live.length === 0 && (
              <Empty title="Nobody is on the road">
                <p>{me.demo ? "Switch to Rider, request a ride, then come back here to follow it." : "New requests show up here within seconds."}</p>
              </Empty>
            )}
            <ul class="cards-list">
              {live.map((t) => (
                <TripRow key={t.id} trip={t} />
              ))}
            </ul>
            {past.length > 0 && <h2>Earlier</h2>}
            <ul class="cards-list">
              {past.map((t) => (
                <TripRow key={t.id} trip={t} />
              ))}
            </ul>
          </>
        )}

        {tab === "drivers" && (
          <>
            {desk.drivers.length === 0 && (
              <Empty title="No drivers yet">
                <p>Applications from the Drive page arrive here.</p>
              </Empty>
            )}
            <ul class="cards-list">
              {[...pending, ...desk.drivers.filter((d) => d.status !== "pending")].map((d) => (
                <li key={d.id}>
                  <div class="card-head">
                    <h3>{d.name}</h3>
                    <span class={`state state-${d.status}`}>{d.online ? "Online" : { none: "", pending: "Waiting for you", approved: "Approved", declined: "Declined" }[d.status]}</span>
                  </div>
                  <p>
                    {d.car}, {d.plate}, {TIER_INFO[d.tier].label}
                  </p>
                  {d.rating !== null && (
                    <p>
                      <Stars value={d.rating} /> from {d.ratings}
                    </p>
                  )}
                  {d.status === "pending" && (
                    <div class="row">
                      <Button onClick={() => decide(d.id, true)}>Approve</Button>
                      <Button kind="quiet" onClick={() => decide(d.id, false)}>
                        Decline
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}

        {tab === "payouts" && (
          <>
            {desk.payouts.length === 0 && (
              <Empty title="No payouts asked for">
                <p>Drivers ask from their Earnings tab.</p>
              </Empty>
            )}
            <ul class="cards-list">
              {desk.payouts.map((p) => (
                <li key={p.id}>
                  <div class="card-head">
                    <h3>{p.driver}</h3>
                    <b>{euros(p.amount)}</b>
                  </div>
                  <p>
                    Asked {when(p.requestedAt)}
                    {p.paidAt > 0 && `, paid ${when(p.paidAt)}`}
                  </p>
                  {p.status === "requested" && (
                    <div class="row">
                      <Button
                        onClick={() =>
                          void act(`/desk/payouts/${p.id}/pay`, {}, { ...desk, payouts: desk.payouts.map((x) => (x.id === p.id ? { ...x, status: "paid", paidAt: Date.now() } : x)) })
                        }
                      >
                        Pay {euros(p.amount)}
                      </Button>
                      <Temp>Test payment</Temp>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}

        {tab === "messages" && (
          <>
            {desk.messages.length === 0 && (
              <Empty title="No messages">
                <p>What people send from the Contact page lands here.</p>
              </Empty>
            )}
            <ul class="cards-list">
              {desk.messages.map((m) => (
                <li key={m.id}>
                  <div class="card-head">
                    <h3>{m.name}</h3>
                    <span class="state">{when(m.sentAt)}</span>
                  </div>
                  <p>
                    <a href={`mailto:${m.email}`}>{m.email}</a>
                  </p>
                  <p class="message">{m.body}</p>
                  {!m.done && (
                    <Button
                      kind="quiet"
                      onClick={() => void act(`/desk/messages/${m.id}/done`, {}, { ...desk, messages: desk.messages.map((x) => (x.id === m.id ? { ...x, done: true } : x)) })}
                    >
                      Mark as answered
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}

const TripRow = ({ trip: t }: { trip: Api.TripView }): JSX.Element => (
  <li>
    <div class="card-head">
      <h3>{STATUS_WORDS[t.status]}</h3>
      <b>{euros(t.fare)}</b>
    </div>
    <TripLine trip={t} />
    <p>
      {t.rider.name}
      {t.driver && ` with ${t.driver.name}`}, {when(t.requestedAt)}
      {t.payment === "failed" && ", card declined"} {(t.rider.simulated || t.driver?.simulated) && <Temp>Simulated</Temp>}
    </p>
  </li>
);
