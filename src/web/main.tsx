import { render, type ComponentType, type JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import type * as Api from "../shared/api";
import { sentence } from "./api";
import { Contact } from "./contact";
import { Demo } from "./demo";
import { DriverApp } from "./driver";
import { Estimate } from "./estimate";
import { whoAmI } from "./hooks";
import { RiderApp, TripsPage } from "./rider";
import { StaffApp } from "./staff/panel";
import { Streets } from "./streets";
import { DemoBar, DemoButtons, Loading, Problem, STAFF_ROLES } from "./ui";

interface AppProps {
  me: Api.MeView;
  streets: Streets;
}
const PAGES: Record<string, { view: ComponentType<AppProps>; open?: boolean; side?: "driver" | "staff" }> = {
  app: { view: RiderApp, open: true },
  driver: { view: DriverApp, side: "driver" },
  staff: { view: StaffApp, side: "staff" },
  trips: { view: TripsPage },
};
const ISLANDS: Record<string, ComponentType> = { estimate: Estimate, contact: Contact, demo: Demo, "demo-buttons": () => <DemoButtons />, "demo-driver": () => <DemoButtons roles={["driver"]} /> };

function Signed({ page }: { page: string }): JSX.Element {
  const [ready, setReady] = useState<AppProps | null>(null);
  const [error, setError] = useState("");
  const { view: View, open = false, side } = PAGES[page] ?? { view: () => null };
  const load = (): void => {
    setError("");
    Promise.all([whoAmI(), Streets.load()]).then(
      ([me, streets]) => {
        if (!me.demo && !open) return location.replace("/demo");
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
  if (side && (side === "staff" ? ready.me.staff === null : ready.me.demo !== side))
    return (
      <>
        <DemoBar me={ready.me} />
        <div class="page-column narrow">
          <h1>This is the {side} side</h1>
          <p>Your demo visit is on another side at the moment. You can change over here or in the yellow bar.</p>
          <DemoButtons roles={side === "staff" ? STAFF_ROLES : [side]} />
        </div>
      </>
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
  if (!me.demo) return;
  const links: Record<Api.DemoRole, [string, string][]> = {
    rider: [["/app", "Ride"], ["/trips", "Trips"]],
    driver: [["/driver", "Driver"]],
    support: [["/staff", "Staff panel"]],
    ops: [["/staff", "Staff panel"]],
    finance: [["/staff", "Staff panel"]],
  };
  box.replaceChildren(
    ...links[me.demo].map(([href, label]) => {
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
