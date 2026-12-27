import { render, type ComponentType, type JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import type * as Api from "../shared/api";
import { Account, Demo, SignIn, SignUp } from "./account";
import { sentence } from "./api";
import { Contact } from "./contact";
import { DeskApp } from "./desk";
import { DriverApp } from "./driver";
import { Estimate } from "./estimate";
import { whoAmI } from "./hooks";
import { RiderApp, TripsPage } from "./rider";
import { Streets } from "./streets";
import { DemoBar, DemoButtons, Loading, Problem } from "./ui";

interface AppProps {
  me: Api.MeView;
  streets: Streets;
}
const PAGES: Record<string, { view: ComponentType<AppProps>; open?: boolean; staff?: boolean }> = {
  app: { view: RiderApp, open: true },
  driver: { view: DriverApp },
  desk: { view: DeskApp, staff: true },
  trips: { view: TripsPage },
  account: { view: Account },
};
const ISLANDS: Record<string, ComponentType> = { estimate: Estimate, contact: Contact, "sign-in": SignIn, "sign-up": SignUp, demo: Demo, "demo-buttons": () => <DemoButtons /> };

function Signed({ page }: { page: string }): JSX.Element {
  const [ready, setReady] = useState<AppProps | null>(null);
  const [error, setError] = useState("");
  const { view: View, open = false, staff = false } = PAGES[page] ?? { view: () => null };
  const load = (): void => {
    setError("");
    Promise.all([whoAmI(), Streets.load()]).then(
      ([me, streets]) => {
        if (!me.signedIn && !open) return location.replace(`/sign-in?next=/${page}`);
        setReady({ me, streets });
      },
      (err: unknown) => setError(sentence(err)),
    );
  };
  useEffect(load, []);
  if (error) return <div class="page-column">{<Problem text={error} retry={load} />}</div>;
  if (!ready)
    return (
      <div class="page-column">
        <Loading label="Opening" />
      </div>
    );
  if (staff && !ready.me.staff)
    return (
      <div class="page-column narrow">
        <h1>This desk is for operators</h1>
        <p>Your account can ride and apply to drive. An operator is added by Wayfare, not from this site.</p>
        <a href="/app">Plan a ride</a>
      </div>
    );
  return (
    <>
      <DemoBar me={ready.me} />
      <View {...ready} />
    </>
  );
}

/** The header is the same static page for everybody; this puts the visitor's own links in. */
async function fillHeader(): Promise<void> {
  const box = document.querySelector("#who");
  if (!box) return;
  const me = await whoAmI();
  if (!me.signedIn) return;
  const links: [string, string][] = [["/app", "Ride"], ["/trips", "Trips"]];
  if (me.driver?.status === "approved") links.push(["/driver", "Driver"]);
  if (me.staff) links.push(["/desk", "Desk"]);
  links.push(["/account", "Account"]);
  box.replaceChildren(
    ...links
      .filter(([href]) => !me.demo || href === "/account" || (me.demo === "rider" && (href === "/app" || href === "/trips")) || href === (me.demo === "staff" ? "/desk" : "/driver"))
      .map(([href, label]) => {
        const a = document.createElement("a");
        a.href = href;
        a.textContent = label;
        if (location.pathname === href) a.setAttribute("aria-current", "page");
        return a;
      }),
  );
}

for (const el of document.querySelectorAll<HTMLElement>("[data-island]")) {
  const View = ISLANDS[el.dataset["island"] ?? ""];
  if (!View) continue;
  el.replaceChildren();
  render(<View />, el);
}
const app = document.querySelector<HTMLElement>("[data-app]");
if (app) render(<Signed page={app.dataset["app"] ?? ""} />, app);
fillHeader().catch((err: unknown) => console.warn(err));
