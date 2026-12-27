import type { JSX } from "preact";
import { DemoButtons } from "./ui";

export function Demo(): JSX.Element {
  return (
    <div class="door wide">
      <h1>Try the demo</h1>
      <p>Each visit gets its own rider, driver and operator. Nobody else sees them, and they are cleared after a day.</p>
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
          <h2>Operator</h2>
          <p>Follow your demo trips, approve a driver and pay out what a driver earned.</p>
          <DemoButtons roles={["staff"]} />
        </li>
      </ul>
      <p class="hint">You can change sides at any time from the yellow bar.</p>
    </div>
  );
}
