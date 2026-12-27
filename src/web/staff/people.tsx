import type { JSX } from "preact";
import { useRef, useState } from "preact/hooks";
import { DOCUMENTS, type Document } from "../../core/people";
import { isClosed } from "../../core/support";
import * as Api from "../../shared/api";
import { TIER_INFO } from "../../shared/fares";
import * as Staff from "../../shared/staff";
import type { StaffView } from "../../shared/staff-view";
import { get, post } from "../api";
import { useWork } from "../hooks";
import { Button, Empty, Loading, Problem, euros, when } from "../ui";
import { Pager, useFilters } from "./list";
import { Ask, CaseStatus, Chip, Notice, Reason, Ref, Refused, RideStatus, Sample, Timeline, parseEuros, type Moment } from "./parts";
import { DOCUMENT_WORDS, REASON_WORDS } from "./words";

const WHO_WORDS: Record<Staff.PeopleFilter["who"], string> = { all: "Everybody", riders: "Riders", drivers: "Drivers", applicants: "Waiting for approval", suspended: "Suspended" };

function Standing({ person: p }: { person: Staff.PersonRow }): JSX.Element {
  if (p.suspended) return <Chip tone="bad">Suspended</Chip>;
  if (p.driver === "pending") return <Chip tone="ask">Applied</Chip>;
  if (p.driver === "declined") return <Chip tone="off">Declined</Chip>;
  return <Chip tone="good">Active</Chip>;
}
const kindOf = (p: Staff.PersonRow): string => (p.driver === "none" ? "Rider" : `Driver, ${TIER_INFO[p.tier].label}`);

export function PeopleList({ query }: { query: URLSearchParams }): JSX.Element {
  const { words, setWords, change, clear, pick } = useFilters("people", query);
  const text = query.toString();
  const { data, error, reload } = useWork(`people?${text}`, () => get(`/staff/people?${text}`, Staff.PeopleAnswer), 20_000);
  const last = useRef<Staff.PeopleAnswer | null>(null);
  if (data) last.current = data;
  const shown = data ?? last.current;
  return (
    <div class="sheet">
      <header class="sheet-head">
        <h1>People</h1>
        {shown && <p class="muted">{shown.total} found. Sample people, except “This visit”.</p>}
      </header>
      <div class="filters" role="search">
        <input type="search" aria-label="Search people" placeholder="Name, car or plate" value={words} onInput={(e) => setWords(e.currentTarget.value)} />
        {pick("who", "Who", WHO_WORDS, "all")}
      </div>
      {error && <Problem text={error} retry={() => void reload()} />}
      {!shown && !error && <Loading label="Loading people" />}
      {shown?.total === 0 && (
        <Empty title="Nobody matches">
          <p>Try fewer words or another group.</p>
          <Button kind="quiet" onClick={clear}>
            Show everybody
          </Button>
        </Empty>
      )}
      {shown && shown.total > 0 && (
        <div class="grid-scroll" aria-busy={!data}>
          <table class="grid people">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Role</th>
                <th scope="col">Standing</th>
                <th scope="col">Last ride</th>
                <th scope="col" class="num">
                  Rides
                </th>
                <th scope="col" class="num">
                  Rating
                </th>
                <th scope="col" class="num">
                  Paid or earned
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.people.map((p) => (
                <tr key={p.id}>
                  <td>
                    <a class="cover" href={`#/people/${p.id}`}>
                      {p.name}
                    </a>
                    {!p.sample && <span class="own">This visit</span>}
                  </td>
                  <td>{kindOf(p)}</td>
                  <td>
                    <Standing person={p} />
                  </td>
                  <td class="muted">{p.lastAt ? when(p.lastAt) : "None yet"}</td>
                  <td class="num">{p.rides}</td>
                  <td class="num">{p.rating === null ? "" : p.rating.toFixed(1)}</td>
                  <td class="num">{p.rides > 0 ? euros(p.fares) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {shown && <Pager page={shown.page} pages={shown.pages} go={(p) => change("page", p, "1")} />}
    </div>
  );
}

type Person = Staff.PersonAnswer["person"];
type Doing = "suspend" | "restore" | "credit" | "approve" | "decline" | null;

export function PersonPage({ id, staff }: { id: string; staff: StaffView }): JSX.Element {
  const { data, error, act, reload } = useWork(id, () => get(`/staff/people/${id}`, Staff.PersonAnswer), 8000);
  const [doing, setDoing] = useState<Doing>(null);
  if (!data) return <div class="sheet">{error ? <Problem text={error} retry={() => void reload()} /> : <Loading label="Opening the person" />}</div>;
  const { person: p, rides, disputes, actions, payouts } = data;
  const may = (x: StaffView["may"][number]): boolean => staff.may.includes(x);
  const driver = p.driver !== "none";
  const send = (path: string, body: unknown): Promise<void> => act(() => post(`/staff/people/${id}/${path}`, Api.Done, body));
  const close = (): void => setDoing(null);
  const stuck = actions.some((a) => a.kind === "credit" && a.state === "pending");
  const moments: Moment[] = [
    { at: p.since, title: driver ? "Joined Wayfare" : "First seen", text: kindOf(p) },
    ...(driver && p.appliedAt > p.since ? [{ at: p.appliedAt, title: "Asked to drive", text: `${p.car}, ${p.plate}` }] : []),
  ];
  return (
    <div class="sheet">
      <a class="up" href="#/people">
        People
      </a>
      <header class="sheet-head">
        <h1>{p.name}</h1>
        <span class="muted">{kindOf(p)}</span>
        <Standing person={p} />
        {p.online && <Chip tone="live">Online now</Chip>}
        {p.sample && <Sample />}
      </header>
      <div class="row tools">
        {!driver && may("person.credit") && <Button onClick={() => setDoing("credit")}>Give credit</Button>}
        {may("person.suspend") && p.driver !== "pending" && p.driver !== "declined" && (
          <Button kind="quiet" onClick={() => setDoing(p.suspended ? "restore" : "suspend")}>
            {p.suspended ? "Restore" : "Suspend"}
          </Button>
        )}
      </div>
      {error && <Problem text={error} />}
      {p.suspended && (
        <p class="needs">
          No new rides until a manager restores this account. They were told: “{p.suspendNotice}”
        </p>
      )}
      {stuck && may("person.credit") && (
        <div class="needs">
          <p>Credit was written down but has not finished moving.</p>
          <Button onClick={() => void send("credit/resume", {}).catch(() => undefined)}>Finish it</Button>
        </div>
      )}
      <div class="split-page">
        <div class="split-main">
          {driver && (
            <Papers
              person={p}
              review={may("driver.review")}
              check={(document) => {
                act(
                  () => post(`/staff/people/${id}/documents`, Api.Done, { document }),
                  (d) => ({ ...d, person: { ...d.person, checked: [...d.person.checked, document] } }),
                ).catch(() => undefined);
              }}
              decide={(yes) => setDoing(yes ? "approve" : "decline")}
            />
          )}
          <section class="card">
            <h2>Rides</h2>
            {rides.length === 0 ? <p class="muted">No rides yet.</p> : <Rides rides={rides} driver={driver} />}
            {p.rides > rides.length && (
              <a class="link" href={`#/rides?q=${encodeURIComponent(p.name)}`}>
                All {p.rides} rides
              </a>
            )}
          </section>
        </div>
        <div class="split-side">
          <section class="card">
            <h2>At a glance</h2>
            <dl class="sums">
              <div>
                <dt>Finished rides</dt>
                <dd>{p.finished}</dd>
              </div>
              <div>
                <dt>Cancelled</dt>
                <dd>{p.cancelled}</dd>
              </div>
              {p.rating !== null && (
                <div>
                  <dt>Rating</dt>
                  <dd>{p.rating.toFixed(2)} of 5</dd>
                </div>
              )}
              <div class="total">
                <dt>{driver ? "Earned" : "Paid"}</dt>
                <dd>{euros(p.fares)}</dd>
              </div>
              {!driver && (
                <div>
                  <dt>Ride credit left</dt>
                  <dd>{euros(p.creditLeft)}</dd>
                </div>
              )}
            </dl>
          </section>
          {disputes.length > 0 && (
            <section class="card">
              <h2>Disputes on their rides</h2>
              <ul class="case-links">
                {disputes.map((d) => (
                  <li key={d.id}>
                    <a href={`#/disputes/${d.id}${isClosed(d.status) ? "?view=closed" : "?view=all"}`}>{REASON_WORDS[d.reason]}</a> <CaseStatus status={d.status} />
                    <p>{d.summary}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {payouts.length > 0 && (
            <section class="card">
              <h2>Payouts</h2>
              <dl class="sums">
                {payouts.slice(0, 6).map((x) => (
                  <div key={x.id}>
                    <dt>
                      {when(x.requestedAt)} {x.status === "requested" && <Chip tone="ask">Asked for</Chip>}
                    </dt>
                    <dd>{euros(x.amount)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          <section class="card">
            <h2>What staff did</h2>
            <Timeline moments={moments} actions={actions} />
          </section>
        </div>
      </div>
      {doing === "suspend" && (
        <Ask title={`Suspend ${p.name}`} submit="Suspend" onClose={close} send={(d) => send("suspend", d)}>
          <p>They get no new rides from now on. A ride under way is still finished.</p>
          <Reason />
          <Notice to={driver ? "the driver" : "the rider"} value={driver ? "Your account is paused while we look into a report. We will write to you today." : "Your account is paused while we look into a ride. We will write to you today."} />
        </Ask>
      )}
      {doing === "restore" && (
        <Ask title={`Restore ${p.name}`} submit="Restore" onClose={close} send={(d) => send("restore", d)}>
          <p>They can {driver ? "go online" : "ask for rides"} again straight away.</p>
          <Reason />
        </Ask>
      )}
      {doing === "credit" && <GiveCredit person={p} onClose={close} send={(body) => send("credit", body)} />}
      {(doing === "approve" || doing === "decline") && (
        <Ask
          title={doing === "approve" ? `Approve ${p.name}` : `Decline ${p.name}`}
          submit={doing === "approve" ? "Approve" : "Decline"}
          onClose={close}
          send={(d) => send("decision", { ...d, approve: doing === "approve" })}
        >
          <Reason />
          <Notice to="the driver" value={doing === "approve" ? "Welcome to Wayfare. You can go online now." : "We cannot take you on now, because one of your documents could not be confirmed."} />
        </Ask>
      )}
    </div>
  );
}

function Rides({ rides, driver }: { rides: Staff.RideRow[]; driver: boolean }): JSX.Element {
  return (
    <div class="grid-scroll plain">
      <table class="grid person-rides">
        <thead>
          <tr>
            <th scope="col">Ride</th>
            <th scope="col">Asked for</th>
            <th scope="col">From and to</th>
            <th scope="col">{driver ? "Rider" : "Driver"}</th>
            <th scope="col">Status</th>
            <th scope="col" class="num">
              Fare
            </th>
          </tr>
        </thead>
        <tbody>
          {rides.map((r) => (
            <tr key={r.id}>
              <td>
                <a class="cover" href={`#/rides/${r.id}`}>
                  <Ref id={r.id} />
                </a>
              </td>
              <td class="muted">{when(r.requestedAt)}</td>
              <td class="wide">
                {r.from} <span class="muted">to</span> {r.to}
              </td>
              <td>{(driver ? r.rider : r.driver) || <span class="muted">None</span>}</td>
              <td>
                <RideStatus status={r.status} />
              </td>
              <td class="num">
                {euros(r.fare)}
                {r.refunded > 0 && <small>−{euros(r.refunded)}</small>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The driver's three documents, drawn here: nobody's real papers are in the demo. */
function Papers({ person: p, review, check, decide }: { person: Person; review: boolean; check: (d: Document) => void; decide: (yes: boolean) => void }): JSX.Element {
  const open = review && p.driver === "pending";
  const missing = DOCUMENTS.length - p.checked.length;
  const lines: Record<Document, [string, string][]> = {
    licence: [["Name", p.name], ["Class", "B, passengers"]],
    insurance: [["Insured", p.name], ["Car", p.car]],
    registration: [["Plate", p.plate], ["Car", p.car]],
  };
  return (
    <section class="card">
      <h2>
        Documents <Sample />
      </h2>
      <ul class="papers">
        {DOCUMENTS.map((d) => {
          const ok = p.checked.includes(d);
          return (
            <li key={d} class={ok ? "ok" : ""}>
              <div class={`paper paper-${d}`}>
                <h3>{DOCUMENT_WORDS[d]}</h3>
                <dl>
                  {lines[d].map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              {ok ? (
                <Chip tone="good">Checked</Chip>
              ) : open ? (
                <Button kind="quiet" onClick={() => check(d)}>
                  Mark as checked<span class="visually-hidden">: {DOCUMENT_WORDS[d]}</span>
                </Button>
              ) : (
                <Chip tone="ask">Not checked</Chip>
              )}
            </li>
          );
        })}
      </ul>
      {open && (
        <div class="row papers-end">
          <Button disabled={missing > 0} onClick={() => decide(true)}>
            Approve driver
          </Button>
          <Button kind="quiet" onClick={() => decide(false)}>
            Decline
          </Button>
          {missing > 0 && <span class="muted">{missing === 1 ? "One document is" : `${missing} documents are`} still to check.</span>}
        </div>
      )}
    </section>
  );
}

function GiveCredit({ person, onClose, send }: { person: Person; onClose: () => void; send: (body: { amount: number; reason: string; notice: string }) => Promise<void> }): JSX.Element {
  const [amount, setAmount] = useState("5.00");
  const [notice, setNotice] = useState<string | null>(null);
  const cents = parseEuros(amount);
  return (
    <Ask
      title={`Credit for ${person.name}`}
      submit="Give credit"
      onClose={onClose}
      send={(d) => {
        if (!cents) throw new Refused("Write the amount like 4.50.");
        if (cents > person.creditLimit) throw new Refused(`You may give at most ${euros(person.creditLimit)} at once.`);
        return send({ amount: cents, reason: d["reason"] ?? "", notice: d["notice"] ?? "" });
      }}
    >
      <div class="field">
        <label for="credit-amount">Amount, in euros</label>
        <div class="amount">
          <input id="credit-amount" inputMode="decimal" autocomplete="off" value={amount} onInput={(e) => setAmount(e.currentTarget.value)} />
          {[300, 500, 1000].map((c) => (
            <button key={c} type="button" onClick={() => setAmount((c / 100).toFixed(2))}>
              {euros(c)}
            </button>
          ))}
        </div>
        <p class="hint">Their next ride uses it first. They have {euros(person.creditLeft)} now.</p>
      </div>
      <Reason />
      <Notice to="the rider" value={notice ?? (cents ? `A thank you for your patience: ${euros(cents)} off your next ride.` : "")} onInput={setNotice} />
    </Ask>
  );
}
