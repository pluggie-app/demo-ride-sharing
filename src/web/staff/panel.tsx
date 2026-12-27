import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import type * as Api from "../../shared/api";
import * as Staff from "../../shared/staff";
import type { StaffView } from "../../shared/staff-view";
import { get } from "../api";
import { useWork } from "../hooks";
import type { Streets } from "../streets";
import { Audit } from "./audit";
import { Approvals, DisputeList, DisputePage, inView } from "./disputes";
import { FinancePage } from "./finance";
import { Messages } from "./messages";
import { OverviewPage } from "./overview";
import { PeopleList, PersonPage } from "./people";
import { RideList, RidePage } from "./rides";
import { useRoute } from "./route";
import { ROLE_WORDS } from "./words";

type Area = "overview" | "finance" | "messages" | "audit" | "disputes" | "approvals" | "rides" | "people";
const AREAS: { area: Area; label: string; needs: StaffView["may"][number] }[] = [
  { area: "overview", label: "Overview", needs: "overview.read" },
  { area: "disputes", label: "Disputes", needs: "dispute.read" },
  { area: "approvals", label: "Approvals", needs: "refund.approve" },
  { area: "rides", label: "Rides", needs: "ride.read" },
  { area: "people", label: "People", needs: "person.read" },
  { area: "messages", label: "Messages", needs: "message.work" },
  { area: "finance", label: "Finance", needs: "finance.read" },
  { area: "audit", label: "Audit trail", needs: "audit.read" },
];
const FIRST: Record<StaffView["role"], Area> = { support: "disputes", ops: "overview", finance: "finance" };

export function StaffApp({ me, streets }: { me: Api.MeView; streets: Streets }): JSX.Element {
  if (!me.staff) throw new Error("the staff panel opened without a staff role");
  return <Panel staff={me.staff} streets={streets} />;
}

function Panel({ staff, streets }: { staff: StaffView; streets: Streets }): JSX.Element {
  const route = useRoute();
  const queue = useWork("queue", () => get("/staff/disputes", Staff.DisputesAnswer), 8000);
  const areas = AREAS.filter((a) => staff.may.includes(a.needs));
  const here = areas.find((a) => a.area === route.area)?.area ?? FIRST[staff.role];
  const main = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLElement>(null);
  useEffect(() => main.current?.scrollTo(0, 0), [here, route.id]);
  useEffect(() => {
    const tab = rail.current?.querySelector<HTMLElement>("[aria-current]");
    if (tab && rail.current) rail.current.scrollLeft = tab.offsetLeft - (rail.current.clientWidth - tab.offsetWidth) / 2;
  }, [here]);
  const waiting: Partial<Record<Area, number>> = {
    disputes: queue.data?.disputes.filter((d) => inView(d, "todo", staff.name)).length ?? 0,
    approvals: queue.data?.approvals.length ?? 0,
  };
  return (
    <div class="staff">
      <nav class="rail" ref={rail} aria-label="Staff panel">
        <p>
          <b>{ROLE_WORDS[staff.role]}</b>
          <span>{staff.name}</span>
        </p>
        {areas.map(({ area, label }) => (
          <a key={area} href={`#/${area}`} aria-current={here === area ? "page" : undefined}>
            {label}
            {(waiting[area] ?? 0) > 0 && <span class="tally">{waiting[area]}</span>}
          </a>
        ))}
      </nav>
      <div class="staff-main" ref={main}>
        {here === "overview" && <OverviewPage streets={streets} />}
        {here === "finance" && <FinancePage staff={staff} />}
        {here === "messages" && <Messages staff={staff} />}
        {here === "audit" && <Audit query={route.query} />}
        {here === "rides" && (route.area === "rides" && route.id ? <RidePage key={route.id} id={route.id} staff={staff} streets={streets} /> : <RideList query={route.query} />)}
        {here === "people" && (route.id ? <PersonPage key={route.id} id={route.id} staff={staff} /> : <PeopleList query={route.query} />)}
        {here === "disputes" && (route.id ? <DisputePage id={route.id} query={route.query} queue={queue} staff={staff} streets={streets} /> : <DisputeList query={route.query} queue={queue} staff={staff} />)}
        {here === "approvals" && <Approvals queue={queue} staff={staff} />}
      </div>
    </div>
  );
}
