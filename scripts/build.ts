import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import sharp from "sharp";
import { html } from "../src/site/layout";
import { PAGES } from "../src/site/pages";

const SITE = "https://wayfare.pluggie.app";
const OUT = "public";
const FAVICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#00573f"/><rect x="2.5" y="2.5" width="27" height="27" rx="5.5" fill="none" stroke="#fff" stroke-width="1.5"/><path d="M7 11l4 10.5L16 12l5 9.5L25 11" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const HEADERS = `/*
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://tiles.openfreemap.org; connect-src 'self' https://tiles.openfreemap.org; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: geolocation=(self), camera=(), microphone=(), payment=()
  Strict-Transport-Security: max-age=31536000

/assets/chunks/*
  Cache-Control: public, max-age=31536000, immutable

/assets/*
  Cache-Control: public, max-age=3600
`;

export async function buildSite(): Promise<void> {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(`${OUT}/assets`, { recursive: true });
  await build({
    entryPoints: ["src/web/main.tsx"],
    outdir: `${OUT}/assets`,
    chunkNames: "chunks/[name]-[hash]",
    bundle: true,
    splitting: true,
    format: "esm",
    target: "es2022",
    minify: true,
    legalComments: "none",
  });
  const css = readFileSync("node_modules/maplibre-gl/dist/maplibre-gl.css", "utf8") + ["src/web/styles.css", "src/web/staff/staff.css"].map((f) => readFileSync(f, "utf8")).join("");
  writeFileSync(`${OUT}/assets/styles.css`, css);
  cpSync("node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs", `${OUT}/assets/maplibre-gl-worker.mjs`);
  cpSync("data/streets.json", `${OUT}/assets/streets.json`);
  const fonts = "node_modules/@fontsource-variable/overpass/files/overpass-latin";
  cpSync(`${fonts}-wght-normal.woff2`, `${OUT}/assets/overpass.woff2`);
  cpSync(`${fonts}-ext-wght-normal.woff2`, `${OUT}/assets/overpass-ext.woff2`);

  const version = createHash("sha256").update(readFileSync(`${OUT}/assets/main.js`)).update(css).digest("hex").slice(0, 10);
  for (const page of PAGES) writeFileSync(`${OUT}/${page.path === "/" ? "index" : page.path.slice(1)}.html`, html(page, { site: SITE, version }));
  const listed = PAGES.filter((p) => !p.unlisted);
  writeFileSync(`${OUT}/sitemap.xml`, `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${listed.map((p) => `<url><loc>${SITE}${p.path}</loc></url>`).join("")}</urlset>`);
  writeFileSync(`${OUT}/robots.txt`, `User-agent: *\nDisallow: /api/\nSitemap: ${SITE}/sitemap.xml\n`);
  writeFileSync(`${OUT}/_redirects`, "/desk /staff 302\n");
  writeFileSync(`${OUT}/_headers`, HEADERS);
  writeFileSync(`${OUT}/favicon.svg`, FAVICON);
  await sharp(Buffer.from(FAVICON)).resize(180, 180).png().toFile(`${OUT}/apple-touch-icon.png`);
  for (const dir of ["shots", "share"]) if (existsSync(`src/site/${dir}`)) cpSync(`src/site/${dir}`, `${OUT}/${dir}`, { recursive: true });
}

if (process.argv[1]?.endsWith("build.ts")) await buildSite();
