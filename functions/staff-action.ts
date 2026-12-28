import * as z from "zod";
import { DeliveryBooks } from "../src/panel/delivery";
import { Refusal, type RefusalCode } from "../src/panel/decide";
import { BooksMoney } from "../src/panel/money";
import { ActionEvent, PanelActions } from "../src/panel/run";
import type { Said } from "../src/panel/rows";
import { createGateway } from "../src/server/gateway";

/** Pluggie sets these two itself and removes them from any call that comes from outside. */
const EVENT_HEADER = "x-pluggie-event";
const RUN_HEADER = "x-pluggie-delivery-id";

const Env = z.object({ PLUGGIE_API_URL: z.url(), PLUGGIE_FUNCTION_TOKEN: z.string().min(1) });

const euros = (amount: number): string => `€${(amount / 100).toFixed(2)}`;

const REFUSED: Record<RefusalCode, (detail: string) => string> = {
  bad_request: (d) => `This request is not complete${d ? `: ${d}` : ""}.`,
  not_found: () => "This record no longer exists.",
  changed: () => "This changed while you were looking at it. Reload and check it again.",
  busy: () => "Someone is working on this right now. Try again in a minute.",
  unfinished: () => "An earlier decision here had stopped half way. It is finished now, so reload and look again.",
  not_paid: () => "This ride has no payment that can be refunded.",
  over_refund: (left) => `Only ${euros(Number(left))} of this ride is left to refund.`,
  over_limit: () => "Support can give back up to €5 on a ride. Ask an operations manager for more.",
  amount_needed: () => "Enter an amount.",
  amount_unwanted: () => "Leave the amount empty when nothing changes.",
  answer_needed: () => "Write an answer to the person who opened the dispute.",
  closed: () => "This dispute is already resolved.",
  not_active: () => "This ride is already over.",
  too_late: () => "The rider is already in the car, so the driver cannot be changed.",
  no_driver: () => "No approved driver has this name or plate.",
  two_drivers: () => "More than one driver has this name. Enter the plate.",
  same_driver: () => "This driver already has the ride.",
  small_car: () => "This driver's car is below the class the rider booked.",
  papers_missing: (d) => `Check these papers first: ${d}.`,
  wrong_status: () => "This is not possible with the driver's current status.",
  driver_busy: () => "This driver is on a ride. Reassign or cancel it first.",
  payment_refused: () => "Payments refused the refund. No money moved.",
};
const DRIVER = { approved: "can drive now", suspended: "is suspended", declined: "is declined", pending: "is waiting for approval" } as const;

function sentence(said: Said): string {
  switch (said.is) {
    case "refunded":
      return `${euros(said.amount)} refunded on ride ${said.ride}.`;
    case "driver_paid":
      return `${euros(said.amount)} added to the driver's earnings for ride ${said.ride}.`;
    case "rejected":
      return `Dispute ${said.dispute} closed with no change.`;
    case "cancelled":
      return `Ride ${said.ride} is cancelled. Nothing was charged.`;
    case "reassigned":
      return `${said.driver} now has ride ${said.ride}.`;
    case "driver":
      return `${said.name} ${DRIVER[said.status]}.`;
  }
}

export async function answer(request: Request, vars: unknown, send: typeof fetch = fetch, now: () => number = Date.now): Promise<Response> {
  if (request.headers.get(EVENT_HEADER) !== "panel.action") return Response.json({ error: "Only a staff panel can call this." }, { status: 403 });
  const event = ActionEvent.safeParse(await request.json());
  if (!event.success) return Response.json({ error: REFUSED.bad_request(event.error.issues[0]?.path.join(".") ?? "") }, { status: 400 });
  const env = Env.parse(vars);
  const gateway = createGateway({ baseUrl: env.PLUGGIE_API_URL, token: env.PLUGGIE_FUNCTION_TOKEN, fetch: send });
  const actions = new PanelActions(new DeliveryBooks(env.PLUGGIE_API_URL, env.PLUGGIE_FUNCTION_TOKEN, send), new BooksMoney(gateway), now);
  try {
    return Response.json({ message: sentence(await actions.run(event.data, request.headers.get(RUN_HEADER) ?? "")) });
  } catch (err) {
    if (err instanceof Refusal) return Response.json({ error: REFUSED[err.code](err.detail) }, { status: 409 });
    // Money may have moved, so the panel must not call this a refusal.
    console.error(err instanceof Error ? err.message : "unknown failure");
    return Response.json({ error: "This did not finish. Wait a minute and press it again to finish it." }, { status: 500 });
  }
}

export default { fetch: (request: Request, env: unknown): Promise<Response> => answer(request, env) };
