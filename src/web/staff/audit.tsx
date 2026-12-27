import type { JSX } from "preact";
import { useRef } from "preact/hooks";
import * as Staff from "../../shared/staff";
import { get } from "../api";
import { useWork } from "../hooks";
import { Button, Empty, Loading, Problem, when } from "../ui";
import { Pager, useFilters } from "./list";
import { Change } from "./parts";
import { ACTION_WORDS, REASON_WORDS, ROLE_WORDS, actionTitle } from "./words";

const WHO: Record<Staff.AuditFilter["role"], string> = { all: "All staff", support: ROLE_WORDS.support, ops: ROLE_WORDS.ops, finance: ROLE_WORDS.finance };
const ABOUT: Record<Staff.AuditFilter["about"], string> = { all: "All topics", money: "Money", rides: "Rides", disputes: "Disputes", people: "People", messages: "Messages" };
const FROM: Record<Staff.AuditFilter["from"], string> = { all: "All visits", visit: "This visit" };

const reasons: Record<string, string> = REASON_WORDS;
const nameOf = (a: Staff.ActionView): string => (a.target.kind === "dispute" ? (reasons[a.target.label] ?? a.target.label) : a.target.label);

const titleOf = (a: Staff.AuditLine): string => {
  if (!a.decidedBy) return actionTitle(a);
  return a.decides ? `${ACTION_WORDS[a.kind]} ${a.state === "declined" ? "declined" : "approved"}` : `${ACTION_WORDS[a.kind]} asked for`;
};

/** Where the thing an action touched can be opened. */
const linkOf = (a: Staff.ActionView): string | null => {
  if (a.disputeId) return `#/disputes/${a.disputeId}`;
  if (a.rideId) return `#/rides/${a.rideId}`;
  if (a.target.kind === "person" && a.target.id) return `#/people/${a.target.id}`;
  return a.target.kind === "payout" ? "#/finance" : null;
};

export function Audit({ query }: { query: URLSearchParams }): JSX.Element {
  const { words, setWords, change, clear, pick } = useFilters("audit", query);
  const text = query.toString();
  const { data, error, reload } = useWork(`audit?${text}`, () => get(`/staff/audit?${text}`, Staff.AuditAnswer), 15_000);
  const last = useRef<Staff.AuditAnswer | null>(null);
  if (data) last.current = data;
  const shown = data ?? last.current;
  return (
    <div class="sheet">
      <header class="sheet-head">
        <h1>Audit trail</h1>
        {shown && <p class="muted">{shown.total} staff {shown.total === 1 ? "action" : "actions"}. Nothing here can be changed or removed by staff.</p>}
      </header>
      <div class="filters" role="search">
        <input type="search" aria-label="Search the audit trail" placeholder="Name, ride or reason" value={words} onInput={(e) => setWords(e.currentTarget.value)} />
        {pick("role", "Who", WHO, "all")}
        {pick("about", "About", ABOUT, "all")}
        {pick("from", "Source", FROM, "all")}
      </div>
      {error && <Problem text={error} retry={() => void reload()} />}
      {!shown && !error && <Loading label="Loading the audit trail" />}
      {shown?.total === 0 && (
        <Empty title="No staff action matches">
          <p>Whatever staff do in this visit is written here at once.</p>
          <Button kind="quiet" onClick={clear}>
            Show everything
          </Button>
        </Empty>
      )}
      {shown && shown.total > 0 && (
        <div class="grid-scroll" aria-busy={!data}>
          <table class="grid audit">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Who</th>
                <th scope="col">What</th>
                <th scope="col">Before and after</th>
                <th scope="col">Reason</th>
              </tr>
            </thead>
            <tbody>
              {shown.actions.map((a) => {
                const link = linkOf(a);
                return (
                  <tr key={`${a.id}${a.decides}`}>
                    <td class="muted">
                      <time dateTime={new Date(a.at).toISOString()}>{when(a.at)}</time>
                    </td>
                    <td>
                      {a.name}
                      {!a.sample && <span class="own">This visit</span>}
                    </td>
                    <td>
                      <b>{titleOf(a)}</b>
                      <small class="on">{link ? <a href={link}>{nameOf(a) || "Open"}</a> : nameOf(a)}</small>
                    </td>
                    <td>
                      {a.decidedBy && (
                        <p>
                          {a.decides && <s>Waiting for approval</s>} <b>{!a.decides ? "Waiting for approval" : a.state === "declined" ? "Declined" : "Approved"}</b>
                        </p>
                      )}
                      <Change action={a} />
                    </td>
                    <td class="wide">
                      {a.reason || (a.kind === "message" && a.notice)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {shown && <Pager page={shown.page} pages={shown.pages} go={(p) => change("page", p, "1")} />}
    </div>
  );
}
