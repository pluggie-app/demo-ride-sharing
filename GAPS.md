# What Wayfare needed and Pluggie did not have

Found while building Wayfare in December 2026. Each line says what the app does instead.

| Service | Gap | What Wayfare does |
|---|---|---|
| Geo | A route has a distance and a duration, but no line to draw and no turns. | Streets come from OpenStreetMap at build time, and the browser finds the path and the turns. The price still uses Geo's distance. |
| Geo | Only Monaco is loaded in production. | Wayfare runs in Monaco only, and says so. |
| Dispatch | It does not run in production. | Offers, timeouts and hand-overs are a small state machine in `src/core/trip.ts`, saved with compare-and-set writes. |
| Telemetry | It does not run in production. | A car's position is worked out from the trip's start time, or sent by the driver's own browser. |
| Ratings | There is no ratings service. | Stars are stored on the trip, with a total on the driver. |
| Notify | Mail is off for this environment. | Nothing is mailed. The contact page says so. |
| Payments | A dispute can only come from a payment processor. There is no route to open one for a customer's complaint. | Disputes, their messages and their outcomes are Wayfare's own records. The refund itself goes through Payments. |
| Ledger | The lists of accounts and postings are closed to the app's own token. It can read one balance or one posting. | The finance page adds up the rides and compares each of the visit's drivers with their balance in Ledger. |
| Panels | A page cannot lock a filter, so a list always shows its whole collection. | The company's books are collections of their own (`ops_…`), apart from the visitors' trips. |
| Panels | Lists with chosen columns, actions, reports and boards are not in the live version yet. | `pluggie.yaml` already describes the lists. The action blocks wait in lines marked `#+` and the two report pages in lines marked `#%` and `#@`; `npm run panel:actions`, `panel:boards` and `panel:board-keys` turn them on. |
| Panels | A role cannot hold a board's key before the board exists, and in a config file roles are applied before panels. | The boards and their keys open in two steps, with an apply after each. |
| Panels | A board card reads one field. It cannot subtract, or group a date by age. | Revenue and refunds are separate cards, and open disputes by age are three number cards. |
| Panels | The boards' documentation says that `pluggie.yaml` does not carry them, but the file's schema accepts them. | The report pages are written in `pluggie.yaml`. |
| Content | A list cannot be filtered by when a row was made. | A visit's scope carries the time it began, and the clean-up reads it from there. |
| Panels | A role that may edit an entry may edit every field of it. Read-only and hidden fields are not enforced on the server. | Every role can only view until the server enforces them. |
| Panels | An action's event does not say which role the person has. | Each limit is an action of its own with its own key: `refund` stops at €5 and `refundAny` does not. |
| Panels | An action's input cannot pick another record. | Reassigning takes the driver's name or plate as text. |
| Management API | It takes a person's or an agent's token only, never the project's own. It answers 401 `E_AUTH`: "a valid personal access token is required (Authorization: Bearer plg_pat_…)". | The panel is applied by hand with such a token. |
| Functions | A Function cannot make a write that depends on the revision it read. | Each action first takes a unique lock entry for that record and revision, so two people cannot both act on it. |
| Functions | Testing one from outside sends no event headers, so a panel's call cannot be imitated. | A second, temporary Function made the calls and was then deleted. |
| Plans | The project's token cannot read the plan's limits or how much is used. | The sample history stays under 300 entries, and a visit's rows go when it ends. |
