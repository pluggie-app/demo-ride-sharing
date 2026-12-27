import type { JSX } from "preact";
import { useState } from "preact/hooks";
import type { DisputeReason } from "../core/support";
import * as Api from "../shared/api";
import * as Staff from "../shared/staff";
import { get, post } from "./api";
import { useWork } from "./hooks";
import { REASON_WORDS, span } from "./staff/words";
import { Button, Problem, euros, useForm } from "./ui";

const REASONS: Record<"rider" | "driver", DisputeReason[]> = {
  rider: ["fare", "route", "wait", "behaviour", "safety", "vehicle", "lost_item", "cancelled", "other"],
  driver: ["fare", "wait", "cancelled", "behaviour", "safety", "damage", "other"],
};
const STATUS: Record<Staff.CaseView["status"], string> = {
  received: "We have your report",
  looking: "Support is looking at it",
  waiting: "We need an answer from you",
  closed: "Closed",
};
const outcome = (c: Staff.CaseView, party: "rider" | "driver"): string => {
  if (party === "rider" && c.refund > 0) return `${euros(c.refund)} given back`;
  if (party === "driver" && c.adjustment !== 0) return c.adjustment > 0 ? `${euros(c.adjustment)} added to your pay` : `${euros(-c.adjustment)} taken back`;
  return c.outcome === "rejected" ? "Closed without a change" : "Closed";
};

/** A rider's or driver's own report about a trip, and what support answers. */
export function CasePanel({ tripId, party }: { tripId: string; party: "rider" | "driver" }): JSX.Element | null {
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState(false);
  const work = useWork(`case${tripId}`, () => get(`/trips/${tripId}/case`, Staff.CaseAnswer), open ? 4000 : null);
  const mine = work.data?.case ?? null;
  const live = mine !== null && mine.status !== "closed";
  if (live !== open) setOpen(live);
  const [text, setText] = useState("");
  const report = useForm(async (d) => {
    await work.act(() => post(`/trips/${tripId}/case`, Api.Done, d));
    setAsking(false);
  });
  if (!work.data) return work.error ? <Problem text={work.error} retry={() => void work.reload()} /> : null;
  if (!mine)
    return asking ? (
      <form class="report" onSubmit={report.onSubmit}>
        <h2>Report a problem</h2>
        <div class="field">
          <label for="case-reason">What is it about?</label>
          <select id="case-reason" name="reason">
            {REASONS[party].map((r) => (
              <option key={r} value={r}>
                {REASON_WORDS[r]}
              </option>
            ))}
          </select>
        </div>
        <div class="field">
          <label for="case-summary">What happened?</label>
          <textarea id="case-summary" name="summary" rows={3} required minLength={5} maxLength={500} />
        </div>
        {report.error && <Problem text={report.error} />}
        <div class="row">
          <Button type="submit" busy={report.busy}>
            {report.busy ? "Sending…" : "Send to support"}
          </Button>
          <Button kind="quiet" onClick={() => setAsking(false)}>
            Not now
          </Button>
        </div>
      </form>
    ) : (
      <Button kind="quiet" onClick={() => setAsking(true)}>
        Report a problem
      </Button>
    );
  const reply = (): void => {
    const words = text.trim();
    if (words.length < 3) return;
    setText("");
    work
      .act(() => post(`/trips/${tripId}/case/messages`, Api.Done, { notice: words }), (a) => ({
        ...a,
        case: a.case && { ...a.case, status: a.case.status === "waiting" ? "looking" : a.case.status, messages: [...a.case.messages, { id: "new", mine: true, from: "You", text: words, at: a.now }] },
      }))
      .catch(() => setText(words));
  };
  return (
    <section class={`my-case my-case-${mine.status}`} aria-label="Your report">
      <div role="status">
        <h2>{mine.status === "closed" ? outcome(mine, party) : STATUS[mine.status]}</h2>
      </div>
      <ul class="talk">
        <li class="mine">
          <p>{mine.summary}</p>
          <small>
            You, {REASON_WORDS[mine.reason].toLowerCase()}, {span(work.data.now - mine.openedAt)} ago
          </small>
        </li>
        {mine.messages.map((m) => (
          <li key={m.id} class={m.mine ? "mine" : ""}>
            <p>{m.text}</p>
            <small>{m.mine ? "You" : m.from}</small>
          </li>
        ))}
        {mine.status === "closed" && mine.answer && (
          <li>
            <p>{mine.answer}</p>
            <small>Wayfare support</small>
          </li>
        )}
      </ul>
      {work.error && <Problem text={work.error} />}
      {live && (
        <form
          class="composer"
          onSubmit={(e) => {
            e.preventDefault();
            reply();
          }}
        >
          <input aria-label="Answer support" placeholder="Write to support" autocomplete="off" maxLength={500} value={text} onInput={(e) => setText(e.currentTarget.value)} />
          <Button type="submit" kind="quiet" disabled={text.trim().length < 3}>
            Send
          </Button>
        </form>
      )}
    </section>
  );
}
