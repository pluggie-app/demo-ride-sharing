import type { JSX } from "preact";
import { useMemo, useState } from "preact/hooks";
import * as Staff from "../../shared/staff";
import { get } from "../api";
import { useClock, useWork } from "../hooks";
import { LiveMap, type Pin } from "../map";
import { carNow } from "../rider";
import type { Path, Streets } from "../streets";
import { Loading, Problem, euros, mins } from "../ui";
import { RideStatus } from "./parts";

const NEED: Record<Staff.NeedKind, { words: (n: number) => string; to: string }> = {
  late: { words: (n) => (n === 1 ? "dispute past its due time" : "disputes past their due time"), to: "#/disputes" },
  unowned: { words: (n) => (n === 1 ? "dispute without an owner" : "disputes without an owner"), to: "#/disputes" },
  approval: { words: (n) => (n === 1 ? "refund to approve" : "refunds to approve"), to: "#/approvals" },
  applicant: { words: (n) => (n === 1 ? "driver waiting for approval" : "drivers waiting for approval"), to: "#/people?who=applicants" },
  payout: { words: (n) => (n === 1 ? "payout to pay" : "payouts to pay"), to: "#/finance" },
  message: { words: (n) => (n === 1 ? "message to answer" : "messages to answer"), to: "#/messages" },
  unpaid: { words: (n) => (n === 1 ? "payment failed today" : "payments failed today"), to: "#/rides?state=unpaid" },
};

export function OverviewPage({ streets }: { streets: Streets }): JSX.Element {
  const { data, error, reload } = useWork("overview", () => get("/staff/overview", Staff.OverviewAnswer), 15_000);
  if (!data) return <div class="sheet">{error ? <Problem text={error} retry={() => void reload()} /> : <Loading label="Loading the overview" />}</div>;
  return (
    <div class="sheet">
      <header class="sheet-head">
        <h1>Overview</h1>
        <p class="muted">Sample company, plus the rides of this visit.</p>
      </header>
      {error && <Problem text={error} />}
      {data.needs.length > 0 && (
        <section aria-labelledby="needs-title">
          <h2 id="needs-title" class="visually-hidden">
            Needs attention
          </h2>
          <ul class="to-do">
            {data.needs.map(({ kind, count }) => (
              <li key={kind}>
                <a href={NEED[kind].to} class={kind === "late" ? "to-do-late" : undefined}>
                  <b>{count}</b> {NEED[kind].words(count)}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Now data={data} streets={streets} />
      <div class="day-page">
        <Numbers today={data.today} before={data.before} />
        <Week days={data.days} />
      </div>
    </div>
  );
}

function Now({ data, streets }: { data: Staff.OverviewAnswer; streets: Streets }): JSX.Element {
  const now = useClock(true, 1000);
  const [picked, pick] = useState<string | null>(null);
  const legs = useMemo(
    () =>
      new Map<string, { path: Path; approach: Path | null }>(
        data.active.map((r) => [r.id, { path: streets.path(r.from, r.to), approach: r.start && r.status === "to_pickup" ? streets.path(r.start, r.from) : null }]),
      ),
    [data.active.map((r) => `${r.id}${r.status}${r.start?.lat ?? ""}`).join()],
  );
  const pins: Pin[] = data.idle.map((d) => ({ id: d.id, kind: "idle", label: `${d.name}, free`, lat: d.lat, lng: d.lng }));
  for (const r of data.active) {
    const leg = legs.get(r.id);
    const { car } = carNow(r, now, leg?.approach ?? null, leg?.path ?? null);
    if (car) pins.push({ id: `car${r.id}`, kind: "car", label: `${r.driver?.name ?? "Car"}, ${r.from.label} to ${r.to.label}`, ...car });
    else if (r.status === "searching") pins.push({ id: `from${r.id}`, kind: "from", label: `${r.rider.name} waits at ${r.from.label}`, lat: r.from.lat, lng: r.from.lng });
  }
  const shown = picked === null ? undefined : legs.get(picked);
  return (
    <section class="now" aria-labelledby="now-title">
      <LiveMap pins={pins} path={shown?.path ?? null} approach={shown?.approach ?? null} fit="all" />
      <div class="now-list">
        <header>
          <h2 id="now-title">On the road now</h2>
          <p class="muted">
            {data.active.length === 1 ? "1 ride" : `${data.active.length} rides`}, {data.idle.length} free {data.idle.length === 1 ? "driver" : "drivers"}
          </p>
        </header>
        {data.active.length === 0 && <p class="now-none">Nobody is riding. Order a ride as the rider and it shows up here.</p>}
        <ul onMouseLeave={() => pick(null)}>
          {data.active.map((r) => (
            <li key={r.id}>
              <a href={`#/rides/${r.id}`} onMouseEnter={() => pick(r.id)} onFocus={() => pick(r.id)} onBlur={() => pick(null)}>
                <b class="clip">
                  {r.from.label} to {r.to.label}
                </b>
                <RideStatus status={r.status} />
                <span class="muted clip">
                  {r.rider.name}
                  {r.driver && ` with ${r.driver.name}`}
                </span>
                {!r.sample && <span class="own">This visit</span>}
              </a>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

const share = (part: number, whole: number): string => (whole === 0 ? "" : ` (${Math.round((100 * part) / whole)}%)`);

function Numbers({ today, before }: { today: Staff.DayView; before: Staff.DayView }): JSX.Element {
  const rows: Array<[string, (d: Staff.DayView) => string]> = [
    ["Rides asked for", (d) => String(d.rides)],
    ["Finished", (d) => `${d.finished}${share(d.finished, d.rides)}`],
    ["Cancelled", (d) => `${d.cancelled}${share(d.cancelled, d.rides)}`],
    ["No driver found", (d) => `${d.unmatched}${share(d.unmatched, d.rides)}`],
    ["Time until the car came", (d) => (d.waitS === 0 ? "" : mins(d.waitS))],
    ["Fares", (d) => euros(d.fares)],
    ["Wayfare’s share", (d) => euros(d.commission)],
    ["Given back", (d) => euros(d.refunded)],
  ];
  return (
    <section class="card">
      <h2>Last 24 hours</h2>
      <table class="numbers">
        <thead>
          <tr>
            <td />
            <th scope="col">Now</th>
            <th scope="col">Day before</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, of]) => (
            <tr key={name}>
              <th scope="row">{name}</th>
              <td>{of(today)}</td>
              <td>{of(before)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const DAY = 24 * 60 * 60_000;
const thousands = (cents: number): string => `€${(cents / 100_000).toFixed(1)}k`;
const weekday = (at: number): string => new Intl.DateTimeFormat("en-GB", { weekday: "short" }).format(at);

function Week({ days }: { days: Staff.DayView[] }): JSX.Element {
  const top = Math.max(1, ...days.map((d) => d.rides));
  return (
    <section class="card">
      <h2>Rides this week</h2>
      <p class="key">
        <span class="key-good">Finished</span>
        <span class="key-lost">Cancelled or no driver</span>
      </p>
      <ol class="week">
        {days.map((d, n) => {
          const lost = d.cancelled + d.unmatched;
          return (
            <li key={d.from}>
              <span class="visually-hidden">
                {d.finished} finished, {lost} cancelled or without a driver,
              </span>
              <span class="bar" aria-hidden="true">
                <b>{d.rides}</b>
                <i class="bar-lost" style={{ height: `${(100 * lost) / top}%` }} />
                <i class="bar-good" style={{ height: `${(100 * (d.rides - lost)) / top}%` }} />
              </span>
              <span>{n === days.length - 1 ? "Now" : weekday(d.from + DAY)}</span>
              <small class="muted">{thousands(d.fares)}</small>
            </li>
          );
        })}
      </ol>
      <p class="hint">Each bar is the 24 hours up to this time of day. Below it, the fares.</p>
    </section>
  );
}
