// Turns an OpenStreetMap extract (Overpass JSON) into the compact street graph the maps draw on.
// Usage: node scripts/build-streets.mjs extract.json data/streets.json
// Data © OpenStreetMap contributors, ODbL.
import { readFileSync, writeFileSync } from "node:fs";

const [, , from, to] = process.argv;
if (!from || !to) throw new Error("usage: build-streets.mjs <overpass.json> <out.json>");
const { elements } = JSON.parse(readFileSync(from, "utf8"));
const at = new Map(elements.filter((e) => e.type === "node").map((n) => [n.id, [n.lat, n.lon]]));
const ways = elements.filter((e) => e.type === "way");

const RANK = { trunk: 0, primary: 0, secondary: 1, tertiary: 1 };
const names = [""];
const nameIndex = new Map([["", 0]]);
const edges = [];
const links = new Map();
for (const w of ways) {
  const t = w.tags;
  const name = t.name ?? "";
  if (!nameIndex.has(name)) nameIndex.set(name, names.push(name) - 1);
  const oneway = t.oneway === "yes" || t.junction === "roundabout" ? 1 : t.oneway === "-1" ? -1 : 0;
  const ids = oneway === -1 ? [...w.nodes].reverse() : w.nodes;
  const rank = RANK[t.highway.replace("_link", "")] ?? (t.highway === "service" ? 3 : 2);
  edges.push({ ids, name: nameIndex.get(name), oneway: oneway !== 0, rank });
  for (let i = 1; i < ids.length; i++) {
    const [a, b] = [ids[i - 1], ids[i]];
    links.set(a, [...(links.get(a) ?? []), b]);
    if (oneway === 0) links.set(b, [...(links.get(b) ?? []), a]);
  }
}

// Keep only the largest strongly connected part, so every kept point can reach every other one.
const reach = (start, next) => {
  const seen = new Set([start]);
  const stack = [start];
  while (stack.length > 0) for (const n of next.get(stack.pop()) ?? []) if (!seen.has(n)) {
    seen.add(n);
    stack.push(n);
  }
  return seen;
};
const back = new Map();
for (const [a, bs] of links) for (const b of bs) back.set(b, [...(back.get(b) ?? []), a]);
let best = new Set();
const done = new Set();
for (const n of links.keys()) {
  if (done.has(n)) continue;
  const there = reach(n, links);
  const both = new Set([...reach(n, back)].filter((x) => there.has(x)));
  for (const x of both) done.add(x);
  if (both.size > best.size) best = both;
}

const index = new Map();
const nodes = [];
const idOf = (n) => {
  if (!index.has(n)) {
    const [lat, lng] = at.get(n);
    index.set(n, nodes.length / 2);
    nodes.push(Math.round((lat - 43.7) * 1e5), Math.round((lng - 7.4) * 1e5));
  }
  return index.get(n);
};
const roads = [];
for (const e of edges) {
  let run = [];
  const flush = () => {
    if (run.length > 1) roads.push([e.name, e.rank, e.oneway ? 1 : 0, ...run]);
    run = [];
  };
  for (const n of e.ids)
    if (best.has(n)) run.push(idOf(n));
    else flush();
  flush();
}
writeFileSync(to, JSON.stringify({ credit: "© OpenStreetMap contributors, ODbL", origin: [43.7, 7.4], names, nodes, roads }));
process.stdout.write(`${nodes.length / 2} points, ${roads.length} roads, ${names.length} names\n`);
