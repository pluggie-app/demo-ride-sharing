import type { JSX } from "preact";
import { useState } from "preact/hooks";
import * as Api from "../../shared/api";
import * as Staff from "../../shared/staff";
import type { StaffView } from "../../shared/staff-view";
import { get, post } from "../api";
import { useWork } from "../hooks";
import { Button, Empty, Loading, Problem, Temp, euros, when } from "../ui";
import { Ask, Chip } from "./parts";

const LINE_WORDS: Record<Staff.LedgerLine["account"], { name: string; about: string }> = {
  cards: { name: "Card money", about: "Paid by riders, less what went back to them" },
  refunds: { name: "Cost of putting things right", about: "Refunds, driver adjustments and ride credit given" },
  commission: { name: "Wayfare’s share", about: "Its part of every paid fare" },
  drivers: { name: "Owed to drivers", about: "Earned and not paid out yet" },
  paid_out: { name: "Paid to drivers", about: "Payouts already made" },
  credit: { name: "Unused ride credit", about: "Riders can still spend it" },
};

export function FinancePage({ staff }: { staff: StaffView }): JSX.Element {
  const { data, error, act, reload } = useWork("finance", () => get("/staff/finance", Staff.FinanceAnswer), 30_000);
  const [paying, setPaying] = useState<Staff.PayoutRow | null>(null);
  if (!data) return <div class="sheet">{error ? <Problem text={error} retry={() => void reload()} /> : <Loading label="Adding up the money" />}</div>;
  const mayPay = staff.may.includes("payout.pay");
  const waiting = data.payouts.filter((p) => p.status === "requested");
  const paid = data.payouts.filter((p) => p.status === "paid").sort((a, b) => b.paidAt - a.paidAt);
  const debit = data.lines.reduce((sum, l) => sum + Math.max(0, l.amount), 0);
  const credit = data.lines.reduce((sum, l) => sum + Math.max(0, -l.amount), 0);
  const pay = (p: Staff.PayoutRow, reason: string): Promise<void> =>
    act(
      () => post(`/staff/payouts/${p.id}/pay`, Api.Done, { reason }),
      (now) => ({ ...now, payouts: now.payouts.map((x) => (x.id === p.id ? { ...x, status: "paid", paidAt: now.now } : x)) }),
    );
  return (
    <div class="sheet">
      <header class="sheet-head">
        <h1>Finance</h1>
        <p class="muted">
          {data.paidRides} paid rides, {euros(data.taken)} in fares. Sample company, plus this visit.
        </p>
        <Temp>Test payments</Temp>
      </header>
      {error && <Problem text={error} />}
      <div class="split-page finance">
        <div class="split-main">
          <section class="card">
            <h2>Payouts to pay</h2>
            {waiting.length === 0 ? (
              <Empty title="Every payout is paid">
                <p>A driver asks for one under Earnings.</p>
              </Empty>
            ) : (
              <Payouts rows={waiting} pay={mayPay ? setPaying : null} />
            )}
          </section>
          <section class="card">
            <h2>Paid</h2>
            <Payouts rows={paid} pay={null} />
          </section>
        </div>
        <aside class="split-side">
          <section class="card">
            <h2>The books</h2>
            <table class="numbers books">
              <thead>
                <tr>
                  <td />
                  <th scope="col">Held or spent</th>
                  <th scope="col">Owed or earned</th>
                </tr>
              </thead>
              <tbody>
                {data.lines.map((l) => (
                  <tr key={l.account}>
                    <th scope="row">
                      {LINE_WORDS[l.account].name}
                      <small class="muted">{LINE_WORDS[l.account].about}</small>
                    </th>
                    <td>{l.amount > 0 && euros(l.amount)}</td>
                    <td>{l.amount < 0 && euros(-l.amount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Total</th>
                  <td>{euros(debit)}</td>
                  <td>{euros(credit)}</td>
                </tr>
              </tfoot>
            </table>
            <Chip tone={debit === credit ? "good" : "bad"}>{debit === credit ? "Both sides are equal" : `Off by ${euros(Math.abs(debit - credit))}`}</Chip>
          </section>
          <section class="card">
            <h2>Checked against the ledger</h2>
            {data.checks.length === 0 && <p class="muted">Sample rides are not booked in Pluggie Ledger. Drive a ride as the driver of this visit, and its account is compared here.</p>}
            {data.checks.map((c) => (
              <div class="ledger-check" key={c.name}>
                <dl class="sums">
                  <div>
                    <dt>{c.name}, from the rides</dt>
                    <dd>{euros(c.rides)}</dd>
                  </div>
                  <div>
                    <dt>In Pluggie Ledger</dt>
                    <dd>{euros(c.ledger)}</dd>
                  </div>
                </dl>
                <Chip tone={c.rides === c.ledger ? "good" : "bad"}>{c.rides === c.ledger ? "They match" : `Off by ${euros(Math.abs(c.rides - c.ledger))}`}</Chip>
              </div>
            ))}
          </section>
        </aside>
      </div>
      {paying && (
        <Ask title={`Pay ${paying.driver}`} submit={`Pay ${euros(paying.amount)}`} onClose={() => setPaying(null)} send={(d) => pay(paying, d.reason ?? "")}>
          <p>{paying.sample ? "A sample driver: it is marked as paid in this visit, and no ledger account changes." : "It is booked in the ledger, and the driver sees it as paid. No bank is connected to this demo."}</p>
          <div class="field">
            <label for="pay-note">Note, if you want one</label>
            <input id="pay-note" name="reason" maxLength={500} autocomplete="off" />
          </div>
        </Ask>
      )}
    </div>
  );
}

function Payouts({ rows, pay }: { rows: Staff.PayoutRow[]; pay: ((p: Staff.PayoutRow) => void) | null }): JSX.Element {
  return (
    <div class="grid-scroll plain">
      <table class="grid payouts">
        <thead>
          <tr>
            <th scope="col">Driver</th>
            <th scope="col">Asked for</th>
            <th scope="col">Paid</th>
            <th scope="col" class="num">
              Amount
            </th>
            {pay && (
              <th scope="col">
                <span class="visually-hidden">Action</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id}>
              <td>
                {p.driverId ? <a href={`#/people/${p.driverId}`}>{p.driver}</a> : p.driver}
                {!p.sample && <span class="own">This visit</span>}
              </td>
              <td class="muted">{when(p.requestedAt)}</td>
              <td class="muted">{p.status === "paid" ? when(p.paidAt) : "Not yet"}</td>
              <td class="num">
                <b>{euros(p.amount)}</b>
              </td>
              {pay && (
                <td class="num">
                  <Button onClick={() => pay(p)}>
                    Pay<span class="visually-hidden"> {p.driver}</span>
                  </Button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
