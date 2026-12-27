import type { JSX } from "preact";
import { useState } from "preact/hooks";
import * as Api from "../../shared/api";
import * as Staff from "../../shared/staff";
import type { StaffView } from "../../shared/staff-view";
import { get, post } from "../api";
import { useWork } from "../hooks";
import { Button, Empty, Loading, Problem, when } from "../ui";
import { Ask, Chip, Reason } from "./parts";

const TOPIC_WORDS: Record<string, string> = { ride: "A ride", driver: "Driving with Wayfare", privacy: "Privacy", other: "Something else" };

export function Messages({ staff }: { staff: StaffView }): JSX.Element {
  const { data, error, act, reload } = useWork("messages", () => get("/staff/messages", Staff.MessagesAnswer), 20_000);
  const [closing, setClosing] = useState<Staff.MessageRow | null>(null);
  const close = (m: Staff.MessageRow, reason: string): Promise<void> =>
    act(
      () => post(`/staff/messages/${m.id}/close`, Api.Done, { reason }),
      (now) => ({ ...now, messages: now.messages.map((x) => (x.id === m.id ? { ...x, handled: { by: staff.name, at: now.now, note: reason } } : x)) }),
    );
  const waiting = data?.messages.filter((m) => !m.handled) ?? [];
  const handled = data?.messages.filter((m) => m.handled) ?? [];
  return (
    <div class="sheet">
      <header class="sheet-head">
        <h1>Messages</h1>
        <p class="muted">From the contact page. Sample messages, except “This visit”.</p>
      </header>
      {error && <Problem text={error} retry={data ? undefined : () => void reload()} />}
      {!data && !error && <Loading label="Loading messages" />}
      {data && waiting.length === 0 && (
        <Empty title="Every message is handled">
          <p>New ones from the contact page show up here.</p>
        </Empty>
      )}
      {waiting.length > 0 && (
        <ul class="approvals">
          {waiting.map((m) => (
            <li key={m.id}>
              <Letter message={m} />
              <Button kind="quiet" onClick={() => setClosing(m)}>
                Mark as handled<span class="visually-hidden">: {m.name}</span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {handled.length > 0 && (
        <>
          <h2>Handled</h2>
          <ul class="approvals">
            {handled.map((m) => (
              <li key={m.id}>
                <Letter message={m} />
                <div>
                  <Chip tone="good">Handled</Chip>
                  <p class="muted">
                    {m.handled?.by}: {m.handled?.note}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
      {closing && (
        <Ask title={`Message from ${closing.name}`} submit="Mark as handled" onClose={() => setClosing(null)} send={(d) => close(closing, d.reason ?? "")}>
          <p>Wayfare sends no mail from here. Write down what you did.</p>
          <Reason hint="For example: called back, umbrella found. It goes into the audit trail." />
        </Ask>
      )}
    </div>
  );
}

const Letter = ({ message: m }: { message: Staff.MessageRow }): JSX.Element => (
  <div>
    <h2>
      {m.name}
      {!m.sample && <span class="own">This visit</span>}
    </h2>
    <p class="muted">
      {TOPIC_WORDS[m.topic] ?? m.topic}, {when(m.sentAt)}, {m.email}
    </p>
    <p>{m.body}</p>
  </div>
);
