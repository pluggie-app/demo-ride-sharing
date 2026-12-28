import type { JSX } from "preact";
import { DemoButtons } from "./ui";

export function Demo(): JSX.Element {
  return (
    <div class="door wide">
      <h1>Try the demo</h1>
      <p>Each visit gets its own rider, driver and staff. Nobody else sees them, and they are cleared when you leave, or after four hours.</p>
      <ul class="demo-sides">
        <li>
          <h2>Rider</h2>
          <p>Plan a ride on the map, watch the car come, pay with a test card and rate the trip.</p>
          <DemoButtons roles={["rider"]} />
        </li>
        <li>
          <h2>Driver</h2>
          <p>Go online, answer an offer before it runs out, follow the turns and see your share.</p>
          <DemoButtons roles={["driver"]} />
        </li>
        <li>
          <h2>Support agent</h2>
          <p>Work the dispute queue, look into a ride, and refund, reassign or cancel it.</p>
          <DemoButtons roles={["support"]} />
        </li>
        <li>
          <h2>Operations manager</h2>
          <p>Agree to the refunds a support agent may not give alone, and see every ride.</p>
          <DemoButtons roles={["ops"]} />
        </li>
        <li>
          <h2>Finance</h2>
          <p>Read each ride's payment, driver share and refunds. Finance can look, not refund.</p>
          <DemoButtons roles={["finance"]} />
        </li>
      </ul>
      <p class="hint">You can change sides at any time from the yellow bar.</p>
    </div>
  );
}
