import { readFileSync } from "node:fs";
import * as z from "zod";

const File = z.object({ origin: z.tuple([z.number(), z.number()]), nodes: z.array(z.number()), roads: z.array(z.array(z.number())) });
const { origin, nodes, roads } = File.parse(JSON.parse(readFileSync("data/streets.json", "utf8")));

const at = (i: number): [number, number] => [origin[0] + (nodes[2 * i] ?? 0) / 1e5, origin[1] + (nodes[2 * i + 1] ?? 0) / 1e5];
const all = Array.from({ length: nodes.length / 2 }, (_, i) => at(i));
const lats = all.map(([lat]) => lat);
const lngs = all.map(([, lng]) => lng);
const [south, north] = [Math.min(...lats), Math.max(...lats)];
const [west, east] = [Math.min(...lngs), Math.max(...lngs)];

const HEIGHT = 1000;
const ky = HEIGHT / (north - south);
const kx = ky * Math.cos((43.74 * Math.PI) / 180);
const width = Math.round((east - west) * kx);

/** Monaco's real street network, one path per road rank. The estimate form draws a route on it. */
export const citySvg = (): string => {
  const paths = [3, 2, 1, 0].map((rank) => {
    const d = roads
      .filter((r) => r[1] === rank)
      .map(([, , , ...ids]) => `M${ids.map((i) => at(i)).map(([lat, lng]) => `${Math.round((lng - west) * kx)} ${Math.round((north - lat) * ky)}`).join("L")}`)
      .join("");
    return `<path class="street rank-${rank}" d="${d}"/>`;
  });
  return `<svg id="city" viewBox="-30 -30 ${width + 60} ${HEIGHT + 60}" data-frame="${[west, north, kx, ky].map((n) => Number(n.toFixed(4))).join(" ")}" role="img" aria-label="The streets of Monaco, with the route of your estimate">${paths.join("")}<path id="way" pathLength="1" d=""/><g id="way-from" transform="translate(-99 -99)"><circle r="13"/></g><g id="way-to" transform="translate(-99 -99)"><rect x="-12" y="-12" width="24" height="24" rx="4"/></g></svg>`;
};
