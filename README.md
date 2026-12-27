# Wayfare

Wayfare is a ride-hailing product for Monaco: a public site, a rider app with a live map, a driver app with turn-by-turn steps, and an operator desk. It is built on [Pluggie](https://pluggie.app), and it is a demonstration: every payment is a test payment and no real car comes.

- **Live:** https://wayfare-rides.partners-0a6.workers.dev
- **Quickest look:** press "Try as a rider". You get prepared accounts of your own, switch between rider, driver and operator in the yellow bar, and disturb nobody. When no driver is online, a clearly marked simulated driver takes the trip.

## What Pluggie does here

| Service | Used for |
|---|---|
| Auth | Accounts for riders, drivers and staff. Wayfare keeps only a sealed, HttpOnly session cookie |
| Content | Trips, people, payouts and messages, in four typed collections |
| Geo | Distance and duration of a trip, which set the fare |
| Payments | One test payment for each trip |
| Ledger | A double-entry posting for each paid trip and each payout |

What was missing, and what the app does about it, is in [GAPS.md](GAPS.md).

## How it is built

```
src/core/     the rules of a trip: states, offers, timeouts, money split
src/server/   the operations, and the only code that talks to Pluggie
src/shared/   the typed API contract, fares and places
src/site/     the public pages, written to static HTML
src/web/      the rider, driver and operator apps (Preact, MapLibre)
worker/       a thin Cloudflare Worker: /api/*, static files, an hourly clean-up
```

- **The browser never sees a Pluggie token.** The Worker holds it as a secret, and every input is parsed with a schema.
- **The server decides who may do what.** Somebody is a rider by default, a driver once an operator has approved them, and an operator only when `is_staff` is set on their `wf_people` entry in Pluggie.
- **A trip can be changed by one person at a time.** Each write names the revision it read, so two drivers cannot accept the same trip.
- **Demo visits are sealed off.** Each has its own scope, never meets real riders or drivers, and is deleted after a day.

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
3. Turn on Auth in the console, with email confirmation off.
4. Put your environment's id in `cloudflare.config.ts`.
5. Set two Worker secrets, `PLUGGIE_TOKEN` and `JOB_KEY` (any long random string), then run `npm run deploy`.

## Credits

Map tiles by [OpenFreeMap](https://openfreemap.org), © [OpenMapTiles](https://openmaptiles.org), data from [OpenStreetMap](https://www.openstreetmap.org/copyright). The street network in `data/streets.json` is OpenStreetMap data under the ODbL. The typeface is Overpass, under the SIL Open Font License.

The code is under the [MIT licence](LICENSE).
