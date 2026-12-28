# Wayfare

Wayfare is a ride-hailing product for Monaco: a public site, a rider app with a live map, a driver app with turn-by-turn steps, and a staff panel for support, operations and finance. It is built on [Pluggie](https://pluggie.app), and it is a demonstration: every payment is a test payment and no real car comes.

- **Live:** https://wayfare.pluggie.app
- **Quickest look:** press "Try as a rider". There is no sign-up. You get a private demo visit, switch between rider, driver and staff in the yellow bar, and disturb nobody. A clearly marked simulated driver takes the trip.

## What Pluggie does here

| Service | Used for |
|---|---|
| Content | Trips, people, payouts, messages, disputes and staff actions, in six typed collections |
| Geo | Distance and duration of a trip, which set the fare |
| Payments | One test payment for each trip, and the refunds staff give |
| Ledger | A double-entry posting for each paid trip, refund, driver adjustment, ride credit and payout |

What was missing, and what the app does about it, is in [GAPS.md](GAPS.md).

## How it is built

```
src/core/     the rules of a trip: states, offers, timeouts, money split
src/server/   the operations, and the only code that talks to Pluggie
src/shared/   the typed API contract, fares and places
src/site/     the public pages, written to static HTML
src/web/      the rider, driver and staff apps (Preact, MapLibre)
worker/       a thin Cloudflare Worker: /api/*, static files, an hourly clean-up
```

- **The browser never sees a Pluggie token.** The Worker holds it as a secret, and every input is parsed with a schema.
- **The server decides who may do what.** The side a visitor is on is in a sealed, HttpOnly cookie, and each call checks it against the visitor's own entry in Pluggie.
- **A trip can be changed by one person at a time.** Each write names the revision it read, so two drivers cannot accept the same trip.
- **Demo visits are sealed off.** Each has its own scope, never meets another visit, and is deleted when the visitor leaves, or four hours after the visit began.

## Run it

You need Node 22 or newer. This starts the whole product with an in-memory backend, so you need no account and no key:

```bash
npm ci
npm run dev
```

`npm run check` runs the linter, the type check and the tests.

## Use your own Pluggie environment

1. Copy `.env.example` to `.env` and fill in a token.
2. Run `npm run setup`. It creates the collections and the ledger accounts.
3. Set two Worker secrets, `PLUGGIE_TOKEN` and `JOB_KEY` (any long random string), then run `npm run deploy`.

## The staff panel

The operations panel is not written here. It is a description in `pluggie.yaml` that Pluggie's Panels service turns into pages, with three roles: support agent, operations manager and finance.

- It works on the company's books: sample rides, riders, drivers, disputes and payouts, all marked as sample. `npm run setup` creates and fills them. Visitors' trips stay out of them.
- What staff may do is in `src/panel/`: refund a ride, resolve a dispute, approve or suspend a driver, reassign or cancel a ride. It runs as one Pluggie Function, `functions/staff-action.ts`. Each action moves money through Payments and Ledger, names the revision it read, and changes nothing when it is repeated.
- Two report pages, rides and disputes, and money, wait in `pluggie.yaml` as marked lines, like the buttons. The top of the file says when and how to open them.
- Applying `pluggie.yaml` needs a person's or an agent's token with the `services.manage` permission.

## Credits

Map tiles by [OpenFreeMap](https://openfreemap.org), © [OpenMapTiles](https://openmaptiles.org), data from [OpenStreetMap](https://www.openstreetmap.org/copyright). The street network in `data/streets.json` is OpenStreetMap data under the ODbL. The typeface is Overpass, under the SIL Open Font License.

The code is under the [MIT licence](LICENSE).
