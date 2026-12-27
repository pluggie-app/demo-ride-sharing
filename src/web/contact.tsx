import type { JSX } from "preact";
import { useState } from "preact/hooks";
import * as Api from "../shared/api";
import { post } from "./api";
import { Button, Field, Problem, useForm } from "./ui";

export function Contact(): JSX.Element {
  const [sent, setSent] = useState(false);
  const form = useForm(async (data) => {
    await post("/messages", Api.Done, data);
    setSent(true);
  });
  if (sent)
    return (
      <div class="sent" role="status">
        <h2>Your message is with the operators</h2>
        <p>They read it on their desk. Wayfare does not send email yet, so an answer comes from a person, not from us automatically.</p>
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
          <option value="account">My account</option>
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
