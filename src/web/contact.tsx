import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import * as Api from "../shared/api";
import { post } from "./api";
import { Button, Field, Problem, useForm } from "./ui";

export function Contact(): JSX.Element {
  const [sent, setSent] = useState(false);
  const thanks = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!sent) return;
    thanks.current?.focus({ preventScroll: true });
    thanks.current?.scrollIntoView({ block: "center" });
  }, [sent]);
  const form = useForm(async (data) => {
    await post("/messages", Api.Done, data);
    setSent(true);
  });
  if (sent)
    return (
      <div class="sent" role="status">
        <h2 ref={thanks} tabIndex={-1}>
          Your message is saved
        </h2>
        <p>The people who run this demonstration can read it. Wayfare does not send email, so no automatic answer follows. In a demo visit you can read it yourself, on the operator side.</p>
        <Button kind="quiet" onClick={() => setSent(false)}>
          Write another
        </Button>
      </div>
    );
  return (
    <form onSubmit={form.onSubmit}>
      <Field label="Name" name="name" autocomplete="name" maxLength={80} />
      <Field label="Email" name="email" type="email" autocomplete="email" maxLength={200} />
      <div class="field">
        <label for="f-topic">About</label>
        <select id="f-topic" name="topic">
          <option value="ride">A ride</option>
          <option value="driver">Driving with Wayfare</option>
          <option value="privacy">My data</option>
          <option value="other">Something else</option>
        </select>
      </div>
      <div class="field">
        <label for="f-body">Message</label>
        <textarea id="f-body" name="body" required minLength={5} maxLength={2000} rows={5} />
      </div>
      {form.error && <Problem text={form.error} />}
      <Button type="submit" busy={form.busy}>
        {form.busy ? "Sending…" : "Send message"}
      </Button>
    </form>
  );
}
