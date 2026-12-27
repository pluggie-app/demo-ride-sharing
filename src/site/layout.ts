export interface Page {
  path: string;
  title: string;
  description: string;
  /** Fills the window and drops the footer: the map screens. */
  app?: boolean;
  /** Left out of search engines and the sitemap. */
  unlisted?: boolean;
  body: string;
}

const MARK = `<svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><rect x="1" y="1" width="30" height="30" rx="7"/><path d="M6 11l4.500 11L16 12l5.500 10L26 11"/></svg>`.replaceAll(".500", ".5");

const NAV: [string, string][] = [
  ["/ride", "Ride"],
  ["/drive", "Drive"],
  ["/safety", "Safety"],
  ["/cities", "Cities"],
  ["/help", "Help"],
];
const FOOT: [string, [string, string][]][] = [
  ["Wayfare", [["/ride", "Ride"], ["/drive", "Drive with us"], ["/cities", "Cities"], ["/safety", "Safety"]]],
  ["Help", [["/help", "Questions"], ["/contact", "Contact"], ["/demo", "Try the demo"]]],
  ["About", [["/about", "About"], ["/privacy", "Privacy"], ["/terms", "Terms"], ["/built-on-pluggie", "Built on Pluggie"]]],
];

const link = (here: string) => ([href, label]: [string, string]): string => `<a href="${href}"${here === href ? ' aria-current="page"' : ""}>${label}</a>`;

export function html(page: Page, { site, version }: { site: string; version: string }): string {
  const full = page.path === "/" ? page.title : `${page.title} · Wayfare`;
  const share = `${site}/share/${page.path === "/" ? "home" : page.path.slice(1)}.png`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1${page.app ? ", viewport-fit=cover" : ""}">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#00573f">
<title>${full}</title>
<meta name="description" content="${page.description}">
${page.unlisted ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${site}${page.path}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Wayfare">
<meta property="og:title" content="${full}">
<meta property="og:description" content="${page.description}">
<meta property="og:url" content="${site}${page.path}">
<meta property="og:image" content="${share}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">`}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preload" href="/assets/overpass.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/styles.css?v=${version}">
<script type="module" src="/assets/main.js?v=${version}"></script>
</head>
<body${page.app ? ' class="app"' : ""}>
<a class="skip" href="#main">Skip to content</a>
<header class="top">
<a class="brand" href="/" aria-label="Wayfare, home">${MARK}<span>Wayfare</span></a>
${page.app ? "" : `<button type="button" class="menu-button" popovertarget="menu">Menu</button>
<nav id="menu" popover aria-label="Main">${NAV.map(link(page.path)).join("")}</nav>`}
<div id="who">${link(page.path)(["/sign-in", "Sign in"])}<a class="button main small" href="/demo">Try the demo</a></div>
</header>
<main id="main">
${page.body}
</main>
${page.app ? "" : `<footer class="foot">
<p class="note"><span class="temp">Demonstration</span> Wayfare is a sample product. Its cars are simulated unless a person drives, and every payment is a test.</p>
<div class="foot-links">${FOOT.map(([title, links]) => `<nav aria-label="${title}"><h2>${title}</h2>${links.map(link(page.path)).join("")}</nav>`).join("")}</div>
<p class="credit">Street data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>. Set in Overpass.</p>
</footer>`}
</body>
</html>
`;
}
