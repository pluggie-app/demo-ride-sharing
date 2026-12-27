# What Wayfare needed and Pluggie did not have

Found while building Wayfare in December 2026. Each line says what the app does instead.

| Service | Gap | What Wayfare does |
|---|---|---|
| Auth | There is no operation for a signed-in person to change their password. | The account page says so instead of showing a form that cannot work. |
| Auth | An environment token cannot turn the Auth feature on; a person must do it in the console. | Sign-up says plainly that accounts are closed until it is on. The demo visit needs no account. |
| Geo | A route has a distance and a duration, but no line to draw and no turns. | Streets come from OpenStreetMap at build time, and the browser finds the path and the turns. The price still uses Geo's distance. |
| Geo | Only Monaco is loaded in production. | Wayfare runs in Monaco only, and says so. |
| Dispatch | It does not run in production. | Offers, timeouts and hand-overs are a small state machine in `src/core/trip.ts`, saved with compare-and-set writes. |
| Telemetry | It does not run in production. | A car's position is worked out from the trip's start time, or sent by the driver's own browser. |
| Ratings | There is no ratings service. | Stars are stored on the trip, with a total on the driver. |
| Notify | Mail is off for this environment. | Nothing is mailed. Forgotten password and contact pages say so. |
