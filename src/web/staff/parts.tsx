import type { ComponentChildren, JSX } from "preact";
import { useState } from "preact/hooks";
import { isClosed, type DisputeStatus, type Priority } from "../../core/support";
import type { StaffView } from "../../shared/staff-view";
import { refOf, type ActionView } from "../../shared/staff";
import * as Api from "../../shared/api";
import { ApiError, post, sentence } from "../api";
import { Button, Dialog, Problem, STATUS_WORDS, Temp, euros, when } from "../ui";
import { DISPUTE_WORDS, PRIORITY_WORDS, ROLE_WORDS, actionTitle, changeOf, moneyWords, span } from "./words";

export const Ref = ({ id }: { id: string }): JSX.Element => <span class="ref">{refOf(id)}</span>;
export const Sample = (): JSX.Element => <Temp>Sample</Temp>;

export type Tone = "live" | "ask" | "good" | "off" | "bad";
export const Chip = ({ tone, children }: { tone: Tone; children: ComponentChildren }): JSX.Element => <span class={`chip chip-${tone}`}>{children}</span>;
const RIDE_TONE: Record<Api.TripView["status"], Tone> = { searching: "ask", to_pickup: "live", waiting: "live", on_trip: "live", completed: "good", cancelled: "off", unmatched: "off" };
export const RideStatus = ({ status }: { status: Api.TripView["status"] }): JSX.Element => <Chip tone={RIDE_TONE[status]}>{STATUS_WORDS[status]}</Chip>;
const CASE_TONE: Record<DisputeStatus, Tone> = { open: "bad", in_review: "live", waiting: "ask", approval: "ask", refunded: "good", adjusted: "good", rejected: "off" };
export const CaseStatus = ({ status }: { status: DisputeStatus }): JSX.Element => <Chip tone={CASE_TONE[status]}>{DISPUTE_WORDS[status]}</Chip>;

const LEVEL: Record<Priority, number> = { low: 1, normal: 2, high: 3, urgent: 4 };
export const PriorityMark = ({ value }: { value: Priority }): JSX.Element => (
  <span class={`priority priority-${value}`}>
    <span aria-hidden="true">
      {[1, 2, 3, 4].map((n) => (
        <i key={n} class={n <= LEVEL[value] ? "on" : ""} />
      ))}
    </span>
    {PRIORITY_WORDS[value]}
  </span>
);
export const Due = ({ at, now, status }: { at: number; now: number; status: DisputeStatus }): JSX.Element =>
  isClosed(status) ? <span class="muted">Closed</span> : at < now ? <strong class="late">{span(now - at)} late</strong> : <span>{span(at - now)}</span>;

interface AskProps {
  title: string;
  submit: string;
  onClose: () => void;
  /** Resolves when it is done; a refusal is shown and what was typed stays. */
  send: (data: Record<string, string>) => Promise<unknown>;
  children: ComponentChildren;
}
/** A question that needs a reason. Money and other final steps go through here. */
export function Ask({ title, submit, onClose, send, children }: AskProps): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const onSubmit = (e: SubmitEvent): void => {
    e.preventDefault();
    if (busy || !(e.currentTarget instanceof HTMLFormElement)) return;
    const data = Object.fromEntries([...new FormData(e.currentTarget)].map(([k, v]) => [k, String(v)]));
    setBusy(true);
    setError("");
    void Promise.resolve().then(() => send(data)).then(onClose, (err: unknown) => {
      setError(err instanceof ApiError || err instanceof Refused ? err.message : sentence(err));
      setBusy(false);
    });
  };
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={onSubmit}>
        {children}
        {error && <Problem text={error} />}
        <div class="row end">
          <Button kind="quiet" onClick={onClose}>
            Go back
          </Button>
          <Button type="submit" busy={busy}>
            {busy ? "Saving…" : submit}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
/** Something the form itself can tell is wrong. */
export class Refused extends Error {}

export const Reason = ({ hint = "Only staff see this. It goes into the audit trail." }: { hint?: string }): JSX.Element => (
  <div class="field">
    <label for="ask-reason">Reason</label>
    <input id="ask-reason" name="reason" required minLength={3} maxLength={500} autocomplete="off" aria-describedby="ask-reason-hint" />
    <p class="hint" id="ask-reason-hint">
      {hint}
    </p>
  </div>
);
export const Notice = ({ to, value, onInput }: { to: string; value?: string; onInput?: (v: string) => void }): JSX.Element => (
  <div class="field">
    <label for="ask-notice">Message to {to}</label>
    <textarea id="ask-notice" name="notice" required minLength={3} maxLength={500} rows={3} {...(onInput ? { value, onInput: (e) => onInput(e.currentTarget.value) } : { defaultValue: value })} />
  </div>
);

export const parseEuros = (text: string): number | null => {
  const m = /^\s*€?\s*(\d{1,3})(?:[.,](\d{1,2}))?\s*$/.exec(text);
  return m ? Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0")) : null;
};
const typed = (cents: number): string => (cents / 100).toFixed(2);

interface GiveProps {
  title: string;
  submit: string;
  /** What can still be given back, the driver's share as it stands, and what was given so far. */
  left: number;
  driverHas: number;
  given: number;
  hasDriver: boolean;
  staff: StaffView;
  /** Whose case it is: that person's side is filled in first. */
  about: "rider" | "driver";
  onClose: () => void;
  send: (ask: { toRider: number; toDriver: number; reason: string; notice: string }) => Promise<unknown>;
}
/** Gives money back to a rider, changes a driver's pay, or both, and says when a manager must agree. */
export function GiveMoney({ title, submit, left, driverHas, given, hasDriver, staff, about, onClose, send }: GiveProps): JSX.Element {
  const [rider, setRider] = useState(about === "rider" && left > 0 ? typed(left) : "0");
  const [way, setWay] = useState<"none" | "take" | "add">(about === "driver" ? "add" : "none");
  const [driver, setDriver] = useState("");
  const toRider = parseEuros(rider);
  const part = way === "none" ? 0 : parseEuros(driver);
  const waits = !staff.may.includes("refund.approve") && given + (toRider ?? 0) + (way === "add" ? (part ?? 0) : 0) > staff.refundLimit;
  const guess = toRider && toRider > 0 ? `We are sorry about this ride. ${euros(toRider)} is on its way back to your card.` : way === "add" && part ? `You are right, and we have added ${euros(part)} to your pay for this ride.` : "";
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <Ask
      title={title}
      submit={waits ? "Send for approval" : submit}
      onClose={onClose}
      send={async (d) => {
        if (toRider === null || part === null) throw new Refused("Write the amount like 4.50.");
        if (toRider > left) throw new Refused(`At most ${euros(left)} can go back on this ride.`);
        if (toRider === 0 && part === 0) throw new Refused("Choose an amount for the rider or for the driver.");
        await send({ toRider, toDriver: way === "take" ? -part : part, reason: d["reason"] ?? "", notice: d["notice"] ?? "" });
      }}
    >
      <div class="field">
        <label for="give-rider">Back to the rider, in euros</label>
        <div class="amount">
          <input id="give-rider" inputMode="decimal" autocomplete="off" value={rider} onInput={(e) => setRider(e.currentTarget.value)} />
          {[25, 50, 100].map((p) => (
            <button key={p} type="button" disabled={left === 0} onClick={() => setRider(typed(Math.round((left * p) / 100)))}>
              {p === 100 ? "All" : `${p}%`}
            </button>
          ))}
        </div>
        <p class="hint">{euros(left)} of this ride can still go back.</p>
      </div>
      {hasDriver && (
        <div class="field">
          <label for="give-way">Driver's pay</label>
          <div class="amount">
            <select id="give-way" value={way} onChange={(e) => setWay(e.currentTarget.value as typeof way)}>
              <option value="none">Stays as it is</option>
              <option value="take">Take back</option>
              <option value="add">Pay extra</option>
            </select>
            {way !== "none" && <input aria-label="Amount for the driver, in euros" inputMode="decimal" placeholder="0.00" required autocomplete="off" value={driver} onInput={(e) => setDriver(e.currentTarget.value)} />}
          </div>
          <p class="hint">The driver has {euros(driverHas)} for this ride.</p>
        </div>
      )}
      <Reason />
      <Notice to={way === "none" || (toRider ?? 0) > 0 ? "the rider" : "the driver"} value={notice ?? guess} onInput={setNotice} />
      {waits && (
        <p class="needs">
          More than {euros(staff.refundLimit)} on one ride needs an operations manager. Nothing moves until they agree.
        </p>
      )}
    </Ask>
  );
}

/** A manager's yes or no to money a support agent asked for. */
export function Decide({ action, agree, onClose, done }: { action: ActionView; agree: boolean; onClose: () => void; done: () => Promise<void> }): JSX.Element {
  return (
    <Ask
      title={agree ? "Approve this" : "Decline this"}
      submit={agree ? `Approve ${euros(Math.max(action.toRider, Math.abs(action.toDriver)))}` : "Decline"}
      onClose={onClose}
      send={async (d) => {
        await post(`/staff/actions/${action.id}/decide`, Api.Done, { agree, decision: d["reason"] ?? "" });
        await done();
      }}
    >
      <p>
        {moneyWords(action.toRider, action.toDriver)}. {action.name} wrote: “{action.reason}”
      </p>
      <Reason hint={agree ? "The money moves as soon as you approve." : "The case goes back to support with this reason."} />
    </Ask>
  );
}

export interface Moment {
  at: number;
  title: string;
  text?: string;
}
/** Everything that happened, oldest first: what the ride did and what people did about it. */
export function Timeline({ moments, actions }: { moments: Moment[]; actions: ActionView[] }): JSX.Element {
  const lines = [...moments.map((m) => ({ at: m.at, key: `${m.title}${m.at}`, body: <Plain moment={m} />, kind: "ride" })), ...actions.map((a) => ({ at: a.at, key: a.id, body: <Did action={a} />, kind: a.state === "approval" ? "ask" : a.kind }))].sort((a, b) => a.at - b.at);
  return (
    <ol class="timeline">
      {lines.map((l) => (
        <li key={l.key} class={`line line-${l.kind}`}>
          <time dateTime={new Date(l.at).toISOString()}>{when(l.at)}</time>
          <div>{l.body}</div>
        </li>
      ))}
    </ol>
  );
}
const Plain = ({ moment }: { moment: Moment }): JSX.Element => (
  <>
    <h3>{moment.title}</h3>
    {moment.text && <p>{moment.text}</p>}
  </>
);
/** The money an action moved, or else what was there before and after it. */
export function Change({ action: a }: { action: ActionView }): JSX.Element | null {
  const money = a.kind === "credit" ? `${euros(a.toRider)} ride credit` : a.kind === "pay_out" ? `${euros(a.toRider)} to the driver` : moneyWords(a.toRider, a.toDriver);
  if (money) return <p class="moved">{money}</p>;
  const change = changeOf(a);
  return (
    change && (
      <p>
        {change.before && <s>{change.before}</s>} {change.after && <b>{change.after}</b>}
      </p>
    )
  );
}

function Did({ action: a }: { action: ActionView }): JSX.Element {
  const fromPerson = a.role === "rider" || a.role === "driver";
  return (
    <>
      <h3>
        {actionTitle(a)} <span class="by">{fromPerson ? a.name : `${a.name}, ${ROLE_WORDS[a.role as keyof typeof ROLE_WORDS] ?? a.role}`}</span>
      </h3>
      <Change action={a} />
      {a.reason && <p>{a.reason}</p>}
      {a.notice && !fromPerson && a.kind !== "note" && (
        <p class="said">
          <span>{a.state === "approval" ? "They will be told" : "They were told"}</span> {a.notice}
        </p>
      )}
      {a.notice && fromPerson && a.notice !== a.reason && <p class="said">{a.notice}</p>}
      {a.decidedBy && (
        <p>
          {a.state === "declined" ? "Declined" : "Approved"} by {a.decidedBy}: {a.decision}
        </p>
      )}
    </>
  );
}
