import { TIERS, TIER_INFO, PLATFORM_PERCENT, euros } from "../shared/fares";
import { PLACES } from "../shared/places";
import { citySvg } from "./city";
import type { Page } from "./layout";

const island = (name: string, inside = ""): string => `<div data-island="${name}">${inside}</div>`;
const app = (name: string): string => `<div data-app="${name}"><noscript><p class="page-column">This screen needs JavaScript for its live map.</p></noscript></div>`;
const shot = (name: string, alt: string, [w, h]: [number, number]): string =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="/shots/${name}-dark.webp"><img src="/shots/${name}-light.webp" alt="${alt}" width="${w}" height="${h}" loading="lazy"></picture>`;
const PHONE: [number, number] = [780, 1560];
const WIDE: [number, number] = [2000, 1250];
const doc = (title: string, lead: string, body: string): string =>
  `<article class="doc"><header><h1>${title}</h1><p class="lead">${lead}</p></header><div class="prose">${body}</div></article>`;

const FARES = `<div class="table-scroll" tabindex="0" role="region" aria-label="Fares"><table><thead><tr><th scope="col">Ride</th><th scope="col">Start</th><th scope="col">Per km</th><th scope="col">Per minute</th><th scope="col">Lowest fare</th></tr></thead><tbody>${TIERS.map((t) => {
  const i = TIER_INFO[t];
  return `<tr><th scope="row">${i.label}<small>${i.line}, ${i.seats} seats</small></th><td>${euros(i.base)}</td><td>${euros(i.perKm)}</td><td>${euros(i.perMin)}</td><td>${euros(i.minimum)}</td></tr>`;
}).join("")}</tbody></table></div>`;

const share = 100 - PLATFORM_PERCENT;

const home = `
<section class="hero">
<div class="city">${citySvg()}</div>
<div class="hero-words">
<h1>Monaco,<br>door to door.</h1>
<p>Set a pick-up and a drop-off. See the fare before you go.</p>
</div>
${island("estimate", '<div class="estimate waiting"></div>')}
</section>

<section class="band ride-band">
<div class="shot phone">${shot("rider", "A trip in progress: the car on the map, the driver, the plate and the fixed fare", PHONE)}</div>
<div>
<h2>Know the car before it turns the corner</h2>
<p>The driver, the car and the plate are on screen as soon as somebody accepts. The car moves along the real streets until it reaches you.</p>
<ul class="plain">
<li><b>One fixed fare.</b> What you accept is what you pay.</li>
<li><b>Free to cancel</b> until the trip starts.</li>
<li><b>A receipt for each ride,</b> kept in your trips.</li>
</ul>
<p><a class="button main" href="/app">Plan a ride</a></p>
</div>
</section>

<section class="band drive-band">
<div>
<h2>Drivers keep ${share}% of every fare</h2>
<p>Each offer shows what you earn, before you accept it. Then turn by turn to the pick-up, and on to the drop-off.</p>
<p><a class="button main" href="/drive">Drive with us</a></p>
</div>
<div class="shot phone">${shot("driver", "The driver screen: the next turn as a green road sign, over the map", PHONE)}</div>
</section>

<section class="band desk-band">
<div>
<h2>And one desk to run it</h2>
<p>Operators follow each trip live, check new drivers and pay out what they earned.</p>
</div>
<div class="shot wide">${shot("desk", "The operator desk: a live trip on the map beside the list of trips", WIDE)}</div>
</section>

<section class="closing">
<h2>Take it for a drive</h2>
<p>Open a prepared rider or driver account. No sign-up. If nobody else is driving, a simulated driver takes your trip.</p>
${island("demo-buttons")}
</section>`;

const ride = `
<section class="opening"><h1>A ride in Monaco, at a price you know</h1><p class="lead">Three kinds of car. The fare is worked out from the street route and fixed when you request.</p><p><a class="button main" href="/app">Plan a ride</a></p></section>
<section class="split"><h2>Fares</h2><div>${FARES}<p class="hint">A fare is the start, plus the distance, plus the time. It is never less than the lowest fare. There is no surge.</p></div></section>
<section class="split"><h2>From door to door</h2><ol class="route">
<li><h3>Set both ends</h3><p>Pick a landmark, type an address or tap the map.</p></li>
<li><h3>Choose a car and request</h3><p>The nearest free driver is asked first and has 20 seconds to answer. Then the next one.</p></li>
<li><h3>Watch it come</h3><p>You see the driver, the car, the plate and the minutes left.</p></li>
<li><h3>Arrive</h3><p>Your card is charged the fixed fare, the receipt appears, and you can rate the ride.</p></li>
</ol></section>
<section class="split"><h2>If plans change</h2><p>Cancel for free at any time before the trip starts. If no driver can be found, you are not charged.</p></section>`;

const drive = `
<section class="opening"><h1>Your car, your hours, ${share}% of the fare</h1><p class="lead">Go online when it suits you. Each offer says what you earn and where it goes, and you are free to decline.</p><p class="row"><a class="button main" href="/driver">Apply to drive</a><a class="button quiet" href="/demo">Try the driver side</a></p></section>
<section class="split"><h2>What you earn</h2><div><div class="table-scroll" tabindex="0" role="region" aria-label="Driver earnings"><table><thead><tr><th scope="col">Fare</th><th scope="col">Yours</th><th scope="col">Wayfare</th></tr></thead><tbody>${[800, 1500, 2400].map((f) => `<tr><td>${euros(f)}</td><td><b>${euros((f * share) / 100)}</b></td><td>${euros((f * PLATFORM_PERCENT) / 100)}</td></tr>`).join("")}</tbody></table></div><p class="hint">Your share is booked when the rider has paid. Ask for a payout from your Earnings tab, and an operator pays it.</p></div></section>
<section class="split"><h2>How to start</h2><ol class="route">
<li><h3>Create an account</h3><p>The same one you ride with.</p></li>
<li><h3>Tell us about the car</h3><p>Model, colour, number plate and the ride type it suits.</p></li>
<li><h3>An operator checks it</h3><p>You see the decision on your driver page.</p></li>
<li><h3>Go online</h3><p>Offers come one at a time, with 20 seconds to answer.</p></li>
</ol></section>
<section class="split"><h2>On the road</h2><p>The next turn is always the biggest thing on screen, drawn like the signs you already read. The rest of the turns are one tap away.</p></section>`;

const safety = doc(
  "Safety",
  "What the app does to keep both seats safe, and what it does not do.",
  `<h2>Before you get in</h2><p>Check the plate. The app shows the driver's name, the car and its number plate as soon as an offer is accepted. If they do not match, do not get in, and cancel. It costs nothing.</p>
<h2>Drivers are approved by a person</h2><p>Nobody can go online before an operator has read the application and approved it. An operator can see each driver's rating.</p>
<h2>Nobody else can follow your trip</h2><p>Only you, your driver and the operators can open it. The server checks that for each request, not the screen.</p>
<h2>What is missing</h2><p>Wayfare is a demonstration. It has no emergency button, no checks of licences or insurance, and no phone line. In an emergency anywhere in Europe, call <a href="tel:112">112</a>.</p>`,
);

const cities = `
<section class="opening"><h1>One city, every street of it</h1><p class="lead">Wayfare drives in Monaco, from Fontvieille to Larvotto. Both ends of a ride must be inside.</p></section>
<section class="split"><h2>Where people go</h2><ul class="places">${PLACES.map((p) => `<li><b>${p.name}</b><span>${p.area}</span></li>`).join("")}</ul></section>
<section class="split"><h2>Why only Monaco</h2><p>The route service behind the app covers one region today, and that region is Monaco. We would rather drive one city properly than draw straight lines across ten. More cities follow when their streets are loaded.</p></section>`;

const about = doc(
  "About Wayfare",
  "A complete ride-hailing service, built to be tried and taken apart.",
  `<p>Wayfare has the three sides such a service needs: riders who want a car, drivers who offer one, and operators who keep it running. Each has its own account and its own screens, and the server decides who may do what.</p>
<h2>It is a demonstration</h2><p>There is no Wayfare company and no fleet. You can really request, drive, pay with a test card, rate and be paid out. No car arrives and no money moves. Wherever something is simulated, a yellow label says so, like the yellow signs that mark a temporary road.</p>
<h2>The simulated driver</h2><p>A ride needs two people. When no driver is online, a simulated one takes the trip, so that one person can see the whole journey. It follows the real streets, six times faster than traffic.</p>
<h2>Open source</h2><p>The code is <a href="https://github.com/pluggie-app/demo-ride-sharing">public on GitHub</a> under the MIT licence. The backend is <a href="/built-on-pluggie">Pluggie</a>.</p>`,
);

const QUESTIONS: [string, [string, string][]][] = [
  [
    "Riding",
    [
      ["Is a real car coming?", "Only if another visitor is driving and accepts your trip, and even then on screen only. Otherwise a simulated driver takes it, and the trip says so."],
      ["How is the fare worked out?", 'From the street distance and time of the route, with the rates on the <a href="/ride">Ride page</a>. It is fixed when you request.'],
      ["Can I cancel?", "Yes, for free, until the trip starts."],
      ["Which card do I need?", "None. You choose between two test cards, one that works and one that is declined. Never type a real card number into this site. It has no field for one."],
      ["My card was declined. What now?", "The trip's receipt keeps a button to pay again with the card that works."],
    ],
  ],
  [
    "Driving",
    [
      ["How do I become a driver?", 'Create an account, then <a href="/driver">apply</a>. An operator reads each application.'],
      ["What happens if I miss an offer?", "It goes to the next driver after 20 seconds. Nothing is held against you."],
      ["Why does the app stop offering me trips?", "Keep the driver page open while you are online. If it is closed for a while, you go offline by yourself."],
    ],
  ],
  [
    "Your account",
    [
      ["I have forgotten my password", "Wayfare does not send email, so there is no reset link yet. You can create a new account with another address."],
      ["Can I change my password?", "Not yet. The account service does not offer it."],
      ["What does a demo visit keep?", "Your demo trips are seen by you alone and cleared after about a day."],
      ["Does it work outside Monaco?", 'Not yet. See <a href="/cities">Cities</a>.'],
    ],
  ],
];
const help = doc(
  "Help",
  'Not here? <a href="/contact">Write to an operator</a>.',
  QUESTIONS.map(([title, qs]) => `<h2>${title}</h2>${qs.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join("")}`).join(""),
);

const contact = doc("Contact", "Your message lands on the operators' desk inside Wayfare.", island("contact"));

const privacy = doc(
  "Privacy",
  "What Wayfare stores, where, and for how long. Last changed on 28 December 2026.",
  `<h2>If you create an account</h2><p>Your name, email address and a protected form of your password are kept by the account service of Pluggie, the backend this site runs on. Wayfare itself never stores your password.</p>
<h2>If you ride or drive</h2><p>We store each trip: the pick-up and drop-off, the times, the fare, the test payment, your rating and comment. For drivers we also store the car, the plate and the last position sent while online. The driver of your trip sees your name and the two ends of the trip.</p>
<h2>If you use the demo</h2><p>A demo visit has no name or email. Its trips are cleared about a day later.</p>
<h2>Cookies</h2><p>One cookie, and only after you sign in or open the demo. It keeps you signed in, and scripts cannot read it. There is no tracking, no advertising and no analytics.</p>
<h2>Other services your browser talks to</h2><p>The live map loads its tiles from OpenFreeMap, which therefore sees your IP address and the area you look at. Address searches go through our server.</p>
<h2>Your position</h2><p>We ask for your device's position only if a driver switches it on, and stop when it is switched off.</p>
<h2>Removing your data</h2><p>Write to us from the <a href="/contact">contact page</a> with the email of your account. A person removes it. Please do not enter anything private: this is a demonstration.</p>`,
);

const terms = doc(
  "Terms",
  "Short, because this is a demonstration. Last changed on 28 December 2026.",
  `<h2>What this is</h2><p>Wayfare shows how a ride-hailing service works. It is not a transport company. No ride you request here will take place, and no contract for one comes about.</p>
<h2>Payments</h2><p>Every payment is a test. No card is asked for and no money moves, neither from riders nor to drivers.</p>
<h2>Using it fairly</h2><p>Do not enter other people's details, do not try to reach accounts that are not yours, and do not flood the service with requests. We may remove accounts that do.</p>
<h2>No promises</h2><p>The service may change, stop or lose data at any time. Do not rely on its routes, times or fares for a real journey.</p>
<h2>The code</h2><p>The source code is available under the MIT licence. Street data is from OpenStreetMap contributors under the ODbL.</p>`,
);

const SERVICES: [string, string][] = [
  ["Auth", "Accounts for riders, drivers and operators. Sessions are kept in one cookie that scripts cannot read."],
  ["Content", "Trips, people, payouts and messages, as typed collections. A trip changes only if nobody changed it first, so two drivers can never both get it."],
  ["Geo", "Address search, street names for a tapped point, and the distance and time each fare is based on."],
  ["Payments", "One test payment for each finished trip."],
  ["Ledger", `Double-entry books. Each paid fare is split ${share} to ${PLATFORM_PERCENT} between driver and Wayfare, and each payout is booked against it.`],
];
const built = doc(
  "Built on Pluggie",
  'The backend of Wayfare is <a href="https://pluggie.app">Pluggie</a>. The site itself is one Cloudflare Worker.',
  `<dl class="services">${SERVICES.map(([n, t]) => `<div><dt>${n}</dt><dd>${t}</dd></div>`).join("")}</dl>
<h2>What Wayfare does itself</h2><p>It offers trips to drivers one after another, works out fares, plays the simulated driver and draws the turns. The turns come from OpenStreetMap streets that ship with the site.</p>
<h2>Read the code</h2><p>Everything is <a href="https://github.com/pluggie-app/demo-ride-sharing">on GitHub</a>, with a list of what we missed in the platform.</p>`,
);

export const PAGES: Page[] = [
  { path: "/", title: "Wayfare: rides in Monaco, door to door", description: "See the fare for a ride in Monaco before you go, then follow the car to your door. A demonstration with test payments.", body: home },
  { path: "/ride", title: "Ride", description: "Three kinds of car, one fixed fare, free to cancel until the trip starts.", body: ride },
  { path: "/drive", title: "Drive with us", description: `Go online when it suits you and keep ${share}% of every fare.`, body: drive },
  { path: "/safety", title: "Safety", description: "How Wayfare keeps riders and drivers safe, and what it does not do.", body: safety },
  { path: "/cities", title: "Cities", description: "Wayfare drives in Monaco, from Fontvieille to Larvotto.", body: cities },
  { path: "/about", title: "About", description: "A complete ride-hailing service, built to be tried and taken apart.", body: about },
  { path: "/help", title: "Help", description: "Answers about riding, driving and your account.", body: help },
  { path: "/contact", title: "Contact", description: "Write to the operators of Wayfare.", body: contact },
  { path: "/privacy", title: "Privacy", description: "What Wayfare stores, where, and for how long.", body: privacy },
  { path: "/terms", title: "Terms", description: "The terms of this demonstration.", body: terms },
  { path: "/built-on-pluggie", title: "Built on Pluggie", description: "Which Pluggie services run Wayfare, and what each one does.", body: built },
  { path: "/demo", title: "Try the demo", description: "Open Wayfare as a rider, a driver or an operator. No sign-up.", body: island("demo") },
  { path: "/sign-in", title: "Sign in", description: "Sign in to Wayfare.", unlisted: true, body: island("sign-in") },
  { path: "/sign-up", title: "Create an account", description: "Create a Wayfare account.", unlisted: true, body: island("sign-up") },
  { path: "/app", title: "Plan a ride", description: "Plan a ride.", unlisted: true, app: true, body: app("app") },
  { path: "/driver", title: "Driver", description: "Your shift.", unlisted: true, app: true, body: app("driver") },
  { path: "/desk", title: "Operator desk", description: "Live trips, drivers and payouts.", unlisted: true, app: true, body: app("desk") },
  { path: "/trips", title: "Your trips", description: "Your trips and receipts.", unlisted: true, body: app("trips") },
  { path: "/account", title: "Your account", description: "Your account.", unlisted: true, body: app("account") },
  {
    path: "/404",
    title: "Wrong turn",
    description: "This page does not exist.",
    unlisted: true,
    body: `<section class="opening lost"><div class="plate turn"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M17 21V9a5 5 0 0 0-10 0v9m0 0-4-4m4 4 4-4"/></svg><div><p>No such street</p><h1>Turn around</h1></div></div><p class="lead">This page does not exist, or it has moved.</p><p class="row"><a class="button main" href="/">Go to the start</a><a class="button quiet" href="/app">Plan a ride</a></p></section>`,
  },
];
