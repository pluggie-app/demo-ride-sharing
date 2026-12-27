import type { JSX } from "preact";
import { useState } from "preact/hooks";
import { Priority, isClosed } from "../../core/support";
import * as Api from "../../shared/api";
import * as Staff from "../../shared/staff";
import type { StaffView } from "../../shared/staff-view";
import { get, post } from "../api";
import { useWork, type Work } from "../hooks";
import type { Streets } from "../streets";
import { Button, Empty, Loading, Problem, euros, when } from "../ui";
import { Ask, CaseStatus, Decide, Due, GiveMoney, Notice, PriorityMark, Reason, Ref, Sample, Timeline } from "./parts";
import { Choice, Fare, People, RideFacts, givenOn } from "./rides";
import { refine } from "./route";
import { PRIORITY_WORDS, REASON_WORDS, ROLE_WORDS, moneyWords, span } from "./words";

export type Queue = Work<Staff.DisputesAnswer>;
type View = "todo" | "mine" | "waiting" | "approval" | "closed";
const VIEW_WORDS: Record<View, string> = { todo: "To do", mine: "Mine", waiting: "Waiting for them", approval: "Needs approval", closed: "Closed" };
const RANK: Record<Priority, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

export const inView = (d: Staff.DisputeRow, view: View, me: string): boolean =>
  view === "closed" ? isClosed(d.status) : view === "mine" ? d.owner === me && !isClosed(d.status) : view === "todo" ? d.status === "open" || d.status === "in_review" : d.status === view;
/** This visit's own cases first, then late ones, then by priority, then by what is due soonest. */
const order = (now: number) => (a: Staff.DisputeRow, b: Staff.DisputeRow): number =>
  Number(a.sample) - Number(b.sample) || Number(b.dueAt < now) - Number(a.dueAt < now) || RANK[a.priority] - RANK[b.priority] || a.dueAt - b.dueAt;

function useView(query: URLSearchParams, queue: Queue, staff: StaffView): { view: View; rows: Staff.DisputeRow[]; count: (v: View) => number } {
  const asked = query.get("view") ?? "";
  const view: View = asked in VIEW_WORDS ? (asked as View) : "todo";
  const all = queue.data?.disputes ?? [];
  const rows = all.filter((d) => inView(d, view, staff.name));
  rows.sort(view === "closed" ? (a, b) => Number(a.sample) - Number(b.sample) || b.closedAt - a.closedAt : order(queue.data?.now ?? 0));
  return { view, rows, count: (v) => all.filter((d) => inView(d, v, staff.name)).length };
}

export function DisputeList({ query, queue, staff }: { query: URLSearchParams; queue: Queue; staff: StaffView }): JSX.Element {
  const { view, rows, count } = useView(query, queue, staff);
  const now = queue.data?.now ?? Date.now();
  return (
    <div class="sheet">
      <header class="sheet-head">
        <h1>Disputes</h1>
        <p class="muted">Sample cases, except “This visit”.</p>
      </header>
      <div class="tabs" role="group" aria-label="Show">
        {(Object.keys(VIEW_WORDS) as View[]).filter((v) => v !== "mine" || staff.may.includes("dispute.work")).map((v) => (
          <button key={v} type="button" aria-pressed={v === view} onClick={() => refine("disputes", new URLSearchParams(v === "todo" ? {} : { view: v }))}>
            {VIEW_WORDS[v]} <span class="tally">{count(v)}</span>
          </button>
        ))}
      </div>
      {queue.error && <Problem text={queue.error} retry={() => void queue.reload()} />}
      {!queue.data && !queue.error && <Loading label="Loading disputes" />}
      {queue.data && rows.length === 0 && (
        <Empty title={view === "mine" ? "You have no open cases" : "Nothing here"}>
          <p>{view === "mine" ? "Open one from To do and take it." : "Cases show up here when their status changes."}</p>
        </Empty>
      )}
      {rows.length > 0 && (
        <div class="grid-scroll">
          <table class="grid cases">
            <thead>
              <tr>
                <th scope="col">Case</th>
                <th scope="col">Priority</th>
                <th scope="col">{view === "closed" ? "Closed" : "Due in"}</th>
                <th scope="col">From</th>
                <th scope="col">Ride</th>
                <th scope="col">Status</th>
                <th scope="col">Owner</th>
                <th scope="col" class="num">
                  {view === "closed" ? "Given back" : "Fare"}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id}>
                  <td class="wide">
                    <a class="cover" href={`#/disputes/${d.id}${view === "todo" ? "" : `?view=${view}`}`}>
                      {REASON_WORDS[d.reason]}
                    </a>
                    {!d.sample && <span class="own">This visit</span>}
                    <small class="clip">{d.summary}</small>
                  </td>
                  <td>
                    <PriorityMark value={d.priority} />
                  </td>
                  <td>{view === "closed" ? <span class="muted">{when(d.closedAt)}</span> : <Due at={d.dueAt} now={now} status={d.status} />}</td>
                  <td>
                    {d.opener}
                    <small>{d.openedBy === "staff" ? "Staff" : ROLE_WORDS[d.openedBy]}</small>
                  </td>
                  <td>
                    <Ref id={d.rideId} />
                    <small class="clip">{d.route}</small>
                  </td>
                  <td>
                    <CaseStatus status={d.status} />
                  </td>
                  <td>{d.owner || <span class="muted">Nobody</span>}</td>
                  <td class="num">{euros(view === "closed" ? d.refund : d.fare)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** The queue beside an open case, so the next one is a click away. */
function QueueStrip({ query, queue, staff, open }: { query: URLSearchParams; queue: Queue; staff: StaffView; open: string }): JSX.Element {
  const { view, rows } = useView(query, queue, staff);
  const now = queue.data?.now ?? Date.now();
  const tail = view === "todo" ? "" : `?view=${view}`;
  return (
    <nav class="strip" aria-label={`Disputes: ${VIEW_WORDS[view]}`}>
      <a class="up" href={`#/disputes${tail}`}>
        Disputes: {VIEW_WORDS[view]}
      </a>
      <ul>
        {rows.map((d) => (
          <li key={d.id}>
            <a href={`#/disputes/${d.id}${tail}`} aria-current={d.id === open ? "page" : undefined}>
              <b>{REASON_WORDS[d.reason]}</b>
              <Due at={d.dueAt} now={now} status={d.status} />
              <span class="clip">{d.opener}</span>
              <PriorityMark value={d.priority} />
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

type Doing = "settle" | "reject" | "priority" | "agree" | "decline" | null;
export function DisputePage({ id, query, queue, staff, streets }: { id: string; query: URLSearchParams; queue: Queue; staff: StaffView; streets: Streets }): JSX.Element {
  const work = useWork(id, () => get(`/staff/disputes/${id}`, Staff.DisputeAnswer), 5000);
  return (
    <div class="case-page">
      <QueueStrip query={query} queue={queue} staff={staff} open={id} />
      {work.data ? (
        <Case key={id} data={work.data} work={work} staff={staff} streets={streets} after={queue.reload} />
      ) : (
        <div class="sheet">{work.error ? <Problem text={work.error} retry={() => void work.reload()} /> : <Loading label="Opening the case" />}</div>
      )}
    </div>
  );
}

function Case({ data, work, staff, streets, after }: { data: Staff.DisputeAnswer; work: Work<Staff.DisputeAnswer>; staff: StaffView; streets: Streets; after: () => Promise<void> }): JSX.Element {
  const { dispute: d, ride, actions, now } = data;
  const [doing, setDoing] = useState<Doing>(null);
  const [mode, setMode] = useState<"reply" | "note" | "evidence">("reply");
  const [text, setText] = useState("");
  const [ask, setAsk] = useState(false);
  const closed = isClosed(d.status);
  const works = staff.may.includes("dispute.work");
  const about = d.openedBy === "driver" ? "driver" : "rider";
  const act = async (send: () => Promise<unknown>, guess?: (now: Staff.DisputeAnswer) => Staff.DisputeAnswer): Promise<void> => {
    await work.act(send, guess);
    void after();
  };
  const path = `/staff/disputes/${d.id}`;
  const waiting = actions.find((a) => a.state === "approval" && a.disputeId === d.id);
  const stuck = actions.find((a) => a.state === "pending" && a.disputeId === d.id && (a.toRider !== 0 || a.toDriver !== 0));
  const line = (kind: Staff.ActionView["kind"], words: Partial<Staff.ActionView>): Staff.ActionView => ({ id: "new", sample: false, kind, state: "done", target: { kind: "dispute", id: d.id, label: "" }, rideId: ride.id, disputeId: d.id, role: staff.role, name: staff.name, before: "", after: "", reason: "", notice: "", toRider: 0, toDriver: 0, at: now, decidedBy: "", decidedAt: 0, decision: "", ...words });
  const canReply = works && !closed && d.openedBy !== "staff";
  const using = canReply ? mode : mode === "reply" ? "note" : mode;
  const send = (): void => {
    const words = text.trim();
    if (words.length < 3) return;
    setText("");
    const sent =
      using === "reply"
        ? act(() => post(`${path}/reply`, Api.Done, { notice: words, ask }), (x) => ({ ...x, dispute: { ...x.dispute, status: ask ? "waiting" : x.dispute.status }, actions: [...x.actions, line("message", { notice: words })] }))
        : act(() => post(`${path}/notes`, Api.Done, { reason: words, evidence: using === "evidence" }), (x) => ({ ...x, actions: [...x.actions, line(using, { reason: words })] }));
    sent.catch(() => setText(words));
  };
  const own = actions.filter((a) => a.disputeId === d.id || a.toRider !== 0 || a.toDriver !== 0);
  return (
    <>
      <div class="sheet case-main">
        <a class="up only-small" href="#/disputes">
          Disputes
        </a>
        <header class="sheet-head">
          <h1>{REASON_WORDS[d.reason]}</h1>
          <CaseStatus status={d.status} />
          {d.sample && <Sample />}
        </header>
        <blockquote class="claim">
          <p>{d.summary}</p>
          <footer>
            Reported by {d.openedBy === "staff" ? "" : `the ${d.openedBy}, `}
            {d.opener}, {when(d.openedAt)}
          </footer>
        </blockquote>
        {work.error && <Problem text={work.error} />}
        {stuck && works && <Problem text="The money for this case stopped half way." retry={() => void act(() => post(`/staff/actions/${stuck.id}/resume`, Api.Done)).catch(() => undefined)} />}
        {waiting && (
          <div class="needs big">
            <h2>{moneyWords(waiting.toRider, waiting.toDriver)}</h2>
            <p>
              {waiting.name} asked for this: “{waiting.reason}”
            </p>
            {staff.may.includes("refund.approve") ? (
              <div class="row">
                <Button onClick={() => setDoing("agree")}>Approve</Button>
                <Button kind="quiet" onClick={() => setDoing("decline")}>
                  Decline
                </Button>
              </div>
            ) : (
              <p>An operations manager must agree before any money moves.</p>
            )}
          </div>
        )}
        {closed && d.answer && (
          <div class="answer">
            <h2>{d.refund > 0 || d.adjustment !== 0 ? moneyWords(d.refund, d.adjustment) : "Closed without a change"}</h2>
            <p>{d.answer}</p>
          </div>
        )}
        <Timeline moments={[]} actions={own.filter((a) => a.kind !== "open_dispute")} />
        {staff.may.includes("ride.note") && (
          <form
            class="composer tall"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <div class="modes" role="group" aria-label="Write as">
              {canReply && (
                <button type="button" aria-pressed={using === "reply"} onClick={() => setMode("reply")}>
                  Reply to the {about}
                </button>
              )}
              <button type="button" aria-pressed={using === "note"} onClick={() => setMode("note")}>
                Internal note
              </button>
              <button type="button" aria-pressed={using === "evidence"} onClick={() => setMode("evidence")}>
                Evidence
              </button>
            </div>
            <textarea
              aria-label={using === "reply" ? `Reply to the ${about}` : using === "note" ? "Internal note" : "Evidence"}
              placeholder={using === "reply" ? `${d.opener} will read this` : using === "note" ? "Only staff see this" : "What you checked and what it shows. Only staff see this"}
              rows={3}
              maxLength={500}
              value={text}
              onInput={(e) => setText(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send();
              }}
            />
            <div class="row end">
              {using === "reply" && (
                <label class="check">
                  <input type="checkbox" checked={ask} onChange={(e) => setAsk(e.currentTarget.checked)} /> Wait for their answer
                </label>
              )}
              <Button type="submit" kind="quiet" disabled={text.trim().length < 3}>
                {using === "reply" ? "Send reply" : "Add"}
              </Button>
            </div>
          </form>
        )}
      </div>
      <aside class="case-side">
        {works && !closed && !waiting && (
          <section class="card outcome">
            <h2>Decide</h2>
            <Button onClick={() => setDoing("settle")}>Settle with money</Button>
            <Button kind="quiet" onClick={() => setDoing("reject")}>
              Reject
            </Button>
          </section>
        )}
        <section class="card">
          <dl class="who">
            <div>
              <dt>Owner</dt>
              <dd>
                {d.owner || <span class="muted">Nobody</span>}
                {works && !closed && d.owner !== staff.name && (
                  <button
                    type="button"
                    class="link"
                    onClick={() => void act(() => post(`${path}/take`, Api.Done), (x) => ({ ...x, dispute: { ...x.dispute, owner: staff.name, status: x.dispute.status === "open" ? "in_review" : x.dispute.status } })).catch(() => undefined)}
                  >
                    Take it
                  </button>
                )}
              </dd>
            </div>
            <div>
              <dt>Priority</dt>
              <dd>
                <PriorityMark value={d.priority} />
                {works && !closed && (
                  <button type="button" class="link" onClick={() => setDoing("priority")}>
                    Change
                  </button>
                )}
              </dd>
            </div>
            <div>
              <dt>{closed ? "Closed" : "Due"}</dt>
              <dd>{closed ? when(d.closedAt) : <Due at={d.dueAt} now={now} status={d.status} />}</dd>
            </div>
          </dl>
        </section>
        <RideFacts ride={ride} now={now} streets={streets} />
        <Fare ride={ride} />
        <People ride={ride} />
      </aside>
      {doing === "settle" && (
        <GiveMoney
          title="Settle this case"
          submit="Settle and close"
          left={ride.left}
          driverHas={ride.driverShare + ride.adjustment}
          given={givenOn(ride)}
          hasDriver={ride.driver !== null}
          staff={staff}
          about={about}
          onClose={() => setDoing(null)}
          send={(money) => act(() => post(`${path}/settle`, Staff.MoneyAnswer, money))}
        />
      )}
      {doing === "reject" && (
        <Ask title="Reject this case" submit="Reject and close" onClose={() => setDoing(null)} send={(x) => act(() => post(`${path}/reject`, Api.Done, x))}>
          <p>No money moves. {d.openedBy === "staff" ? "The case closes" : `${d.opener} sees your message`}.</p>
          <Reason />
          <Notice to={`the ${about}`} value="We checked this ride and found that everything was in order, so nothing changes." />
        </Ask>
      )}
      {doing === "priority" && (
        <Ask title="Change the priority" submit="Change it" onClose={() => setDoing(null)} send={(x) => act(() => post(`${path}/priority`, Api.Done, x))}>
          <Choice name="priority" label="Priority" value={d.priority} options={Priority.options.map((p) => [p, PRIORITY_WORDS[p]])} />
          <Reason />
        </Ask>
      )}
      {(doing === "agree" || doing === "decline") && waiting && <Decide action={waiting} agree={doing === "agree"} onClose={() => setDoing(null)} done={async () => void (await Promise.all([work.reload(), after()]))} />}
    </>
  );
}

/** Money that waits for a manager, from cases and from rides. */
export function Approvals({ queue, staff }: { queue: Queue; staff: StaffView }): JSX.Element {
  const [open, setOpen] = useState<{ action: Staff.ActionView; agree: boolean } | null>(null);
  const rows = [...(queue.data?.approvals ?? [])].sort((a, b) => Number(a.sample) - Number(b.sample) || a.at - b.at);
  const now = queue.data?.now ?? Date.now();
  return (
    <div class="sheet">
      <header class="sheet-head">
        <h1>Approvals</h1>
        <p class="muted">Money above {euros(staff.refundLimit)} on one ride waits here.</p>
      </header>
      {queue.error && <Problem text={queue.error} retry={() => void queue.reload()} />}
      {!queue.data && !queue.error && <Loading label="Loading approvals" />}
      {queue.data && rows.length === 0 && (
        <Empty title="Nothing waits for you">
          <p>When a support agent asks for more than their limit, it appears here.</p>
        </Empty>
      )}
      <ul class="approvals">
        {rows.map((a) => (
          <li key={a.id}>
            <div>
              <h2>{moneyWords(a.toRider, a.toDriver)}</h2>
              <p>
                <a href={a.disputeId ? `#/disputes/${a.disputeId}?view=approval` : `#/rides/${a.rideId}`}>
                  <Ref id={a.rideId} /> {a.target.label}
                </a>{" "}
                {a.sample ? <Sample /> : <span class="own">This visit</span>}
              </p>
              <p>“{a.reason}”</p>
              <p class="muted">
                {a.name}, {span(now - a.at)} ago
              </p>
            </div>
            {staff.may.includes("refund.approve") && (
              <div class="row">
                <Button onClick={() => setOpen({ action: a, agree: true })}>Approve</Button>
                <Button kind="quiet" onClick={() => setOpen({ action: a, agree: false })}>
                  Decline
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {open && <Decide {...open} onClose={() => setOpen(null)} done={queue.reload} />}
    </div>
  );
}
