import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import * as Api from "../shared/api";
import { get, post, sentence } from "./api";
import { Button, DemoButtons, Field, Problem, useForm } from "./ui";

/** Only a path on this site is followed after signing in. */
export function nextPage(search: string, otherwise: string): string {
  const next = new URLSearchParams(search).get("next") ?? "";
  return /^\/[a-z-]+$/.test(next) ? next : otherwise;
}
const home = (me: Api.MeView): string => (me.staff ? "/desk" : me.driver?.status === "approved" ? "/driver" : "/app");
const carry = location.search.includes("next=") ? location.search : "";

export function SignIn(): JSX.Element {
  const form = useForm(async ({ email, password }) => {
    const me = await post("/sign-in", Api.MeView, { email, password });
    location.assign(nextPage(location.search, home(me)));
  });
  return (
    <div class="door">
      <h1>Sign in</h1>
      <Closed />
      <form method="post" onSubmit={form.onSubmit}>
        <Field label="Email" name="email" type="email" autocomplete="username" maxLength={200} />
        <Field label="Password" name="password" type="password" autocomplete="current-password" maxLength={200} />
        {form.error && <Problem text={form.error} />}
        <Button type="submit" busy={form.busy}>
          {form.busy ? "Signing in…" : "Sign in"}
        </Button>
      </form>
      <p>
        New here? <a href={`/sign-up${carry}`}>Create an account</a>
      </p>
      <details>
        <summary>Forgotten your password?</summary>
        <p>Wayfare does not send email yet, so we cannot send you a reset link. Create a new account with another address, or look around in the demo.</p>
      </details>
      <DemoBox />
    </div>
  );
}

export function SignUp(): JSX.Element {
  const form = useForm(async ({ name, email, password }) => {
    await post("/sign-up", Api.MeView, { name, email, password });
    location.assign(nextPage(location.search, "/app"));
  });
  return (
    <div class="door">
      <h1>Create an account</h1>
      <Closed />
      <p>One account for riding and driving. No confirmation email, you can start at once.</p>
      <form method="post" onSubmit={form.onSubmit}>
        <Field label="Name" name="name" autocomplete="name" maxLength={80} />
        <Field label="Email" name="email" type="email" autocomplete="username" maxLength={200} />
        <Field label="Password" name="password" type="password" autocomplete="new-password" minLength={8} maxLength={200} hint="At least 8 characters. Use one you do not use elsewhere." />
        <p class="hint">
          By creating an account you agree to the <a href="/terms">terms</a>. The <a href="/privacy">privacy page</a> says what we store.
        </p>
        {form.error && <Problem text={form.error} />}
        <Button type="submit" busy={form.busy}>
          {form.busy ? "Creating…" : "Create account"}
        </Button>
      </form>
      <p>
        Have one already? <a href={`/sign-in${carry}`}>Sign in</a>
      </p>
      <DemoBox />
    </div>
  );
}

/** Says before anybody fills in a form that accounts cannot be used yet. */
function Closed(): JSX.Element | null {
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    get("/accounts", Api.AccountsView).then(
      ({ open }) => setClosed(!open),
      (err: unknown) => console.warn(err),
    );
  }, []);
  return closed ? <Problem text="Accounts are not open yet. Try the demo below: it needs none." /> : null;
}

const DemoBox = (): JSX.Element => (
  <aside class="demo-box">
    <h2>Just looking?</h2>
    <p>Open a prepared account. No sign-up, and nothing you do there touches anybody else.</p>
    <DemoButtons first="quiet" />
  </aside>
);

export function Demo(): JSX.Element {
  return (
    <div class="door wide">
      <h1>Try the demo</h1>
      <p>Each visit gets its own prepared accounts. Nobody else sees them, and they are cleared after a day.</p>
      <ul class="demo-sides">
        <li>
          <h2>Rider</h2>
          <p>Plan a ride on the map, watch the car come, pay with a test card and rate the trip.</p>
          <DemoButtons roles={["rider"]} />
        </li>
        <li>
          <h2>Driver</h2>
          <p>Go online, answer an offer before it runs out, follow the turns and see your share.</p>
          <DemoButtons roles={["driver"]} first="main" />
        </li>
        <li>
          <h2>Operator</h2>
          <p>Follow your demo trips, approve a driver and pay out what a driver earned.</p>
          <DemoButtons roles={["staff"]} first="main" />
        </li>
      </ul>
      <p class="hint">You can change sides at any time from the yellow bar.</p>
    </div>
  );
}

export function Account({ me }: { me: Api.MeView }): JSX.Element {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const leave = async (): Promise<void> => {
    setBusy(true);
    try {
      await post("/sign-out", Api.Done);
      location.assign("/");
    } catch (err) {
      setError(sentence(err));
      setBusy(false);
    }
  };
  const driver = me.driver;
  return (
    <div class="page-column narrow">
      <h1>{me.name}</h1>
      {me.demo ? <p>This is a prepared demo account. It has no email or password.</p> : <p>{me.email}</p>}
      <section>
        <h2>Riding</h2>
        <p>
          <a href="/app">Plan a ride</a> or look at <a href="/trips">your trips</a>.
        </p>
      </section>
      <section>
        <h2>Driving</h2>
        {!driver && (
          <p>
            You are not a driver yet. <a href="/driver">Apply to drive</a>.
          </p>
        )}
        {driver?.status === "pending" && <p>Your application is waiting for an operator.</p>}
        {driver?.status === "declined" && (
          <p>
            Your application was declined. <a href="/driver">Change it and send it again</a>.
          </p>
        )}
        {driver?.status === "approved" && (
          <p>
            You drive a {driver.car}. <a href="/driver">Open the driver side</a>.
          </p>
        )}
      </section>
      {me.staff && (
        <section>
          <h2>Operations</h2>
          <p>
            <a href="/desk">Open the operator desk</a>
          </p>
        </section>
      )}
      {!me.demo && (
        <section>
          <h2>Password</h2>
          <p>Changing a password is not possible yet. The account service Wayfare uses does not offer it, and we do not keep a password store of our own.</p>
        </section>
      )}
      {error && <Problem text={error} />}
      <Button kind="quiet" busy={busy} onClick={() => void leave()}>
        {me.demo ? "Leave the demo" : "Sign out"}
      </Button>
    </div>
  );
}
