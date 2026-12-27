import * as z from "zod";
import { metresBetween, type LatLng } from "../shared/geo";

export const StreetFile = z.object({
  origin: z.tuple([z.number(), z.number()]),
  names: z.array(z.string()),
  nodes: z.array(z.number()),
  roads: z.array(z.array(z.number())),
});
export type StreetFile = z.infer<typeof StreetFile>;

interface Edge {
  to: number;
  metres: number;
  name: string;
  cost: number;
}
export type Turn = "start" | "straight" | "left" | "right" | "slight-left" | "slight-right" | "back" | "arrive";
export interface Step {
  turn: Turn;
  street: string;
  /** Where along the path this step begins, and how long it lasts. */
  fromM: number;
  metres: number;
}
export interface Path {
  points: LatLng[];
  /** Distance from the start at each point. */
  along: number[];
  metres: number;
  steps: Step[];
}

/** Main roads are quicker than lanes, so the drawn way keeps to them. */
const SLOWNESS = [1, 1.15, 1.5, 2.4];

const bearing = (a: LatLng, b: LatLng): number => {
  const x = (b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180);
  return (Math.atan2(x, b.lat - a.lat) * 180) / Math.PI;
};
const turnFor = (before: number, after: number): Turn => {
  const d = ((after - before + 540) % 360) - 180;
  const side = d < 0 ? "left" : "right";
  if (Math.abs(d) > 160) return "back";
  if (Math.abs(d) > 45) return side;
  return Math.abs(d) > 18 ? `slight-${side}` : "straight";
};

/** Monaco's drivable streets, with a way found between any two spots. */
export class Streets {
  private readonly points: LatLng[] = [];
  private readonly edges: Edge[][] = [];

  constructor({ origin: [lat, lng], names, nodes, roads }: StreetFile) {
    for (let i = 0; i + 1 < nodes.length; i += 2) {
      this.points.push({ lat: lat + (nodes[i] ?? 0) / 1e5, lng: lng + (nodes[i + 1] ?? 0) / 1e5 });
      this.edges.push([]);
    }
    for (const [name = 0, rank = 3, oneway = 0, ...ids] of roads)
      for (let i = 1; i < ids.length; i++) {
        const [a = 0, b = 0] = [ids[i - 1], ids[i]];
        const metres = metresBetween(this.at(a), this.at(b));
        const edge = { metres, name: names[name] ?? "", cost: metres * (SLOWNESS[rank] ?? 2.4) };
        this.edges[a]?.push({ to: b, ...edge });
        if (oneway === 0) this.edges[b]?.push({ to: a, ...edge });
      }
  }

  static async load(): Promise<Streets> {
    const res = await fetch("/assets/streets.json");
    if (!res.ok) throw new Error(`streets: ${res.status}`);
    return new Streets(StreetFile.parse(await res.json()));
  }

  private at(i: number): LatLng {
    const p = this.points[i];
    if (!p) throw new Error(`no street point ${i}`);
    return p;
  }

  private nearest(p: LatLng): number {
    let best = 0;
    let least = Infinity;
    this.points.forEach((q, i) => {
      const d = (q.lat - p.lat) ** 2 + ((q.lng - p.lng) * 0.7225) ** 2;
      if (d < least) [best, least] = [i, d];
    });
    return best;
  }

  /** A* over the street graph. The graph is strongly connected, so there is always a way. */
  path(from: LatLng, to: LatLng): Path {
    const [start, goal] = [this.nearest(from), this.nearest(to)];
    const target = this.at(goal);
    const cost = new Map([[start, 0]]);
    const came = new Map<number, { from: number; edge: Edge }>();
    const closed = new Set<number>();
    const open: [number, number][] = [[0, start]];
    while (open.length > 0) {
      const [, here] = pop(open);
      if (here === goal) break;
      if (closed.has(here)) continue;
      closed.add(here);
      for (const edge of this.edges[here] ?? []) {
        const g = (cost.get(here) ?? 0) + edge.cost;
        if (g >= (cost.get(edge.to) ?? Infinity)) continue;
        cost.set(edge.to, g);
        came.set(edge.to, { from: here, edge });
        push(open, [g + metresBetween(this.at(edge.to), target), edge.to]);
      }
    }
    const legs: Edge[] = [];
    for (let at = goal; at !== start; ) {
      const step = came.get(at);
      if (!step) throw new Error("the street graph is broken");
      legs.unshift(step.edge);
      at = step.from;
    }
    return this.describe([this.at(start), ...legs.map((e) => this.at(e.to))], legs);
  }

  private describe(points: LatLng[], legs: Edge[]): Path {
    const along = [0];
    for (const leg of legs) along.push((along.at(-1) ?? 0) + leg.metres);
    const metres = along.at(-1) ?? 0;
    const steps: Step[] = [];
    legs.forEach((leg, i) => {
      const last = steps.at(-1);
      const [a, b, before] = [points[i], points[i + 1], points[i - 1]];
      if (!a || !b) return;
      const turn = before ? turnFor(bearing(before, a), bearing(a, b)) : "start";
      const name = leg.name || last?.street || "";
      const turned = turn === "left" || turn === "right" || turn === "back";
      if (last && name === last.street && !(turned && leg.name !== "" && last.metres > 60)) last.metres += leg.metres;
      else if (last && last.metres < 15) Object.assign(last, { street: name, metres: last.metres + leg.metres });
      else steps.push({ turn, street: name, fromM: along[i] ?? 0, metres: leg.metres });
    });
    steps.push({ turn: "arrive", street: "", fromM: metres, metres: 0 });
    return { points, along, metres, steps };
  }
}

/** Where a car is after `metres` of a path, and which way it faces. */
export function pointAlong(path: Path, metres: number): LatLng & { bearing: number } {
  const reached = path.along.findIndex((d) => d >= metres);
  const i = Math.max(1, reached === -1 ? path.along.length - 1 : reached);
  const [a, b] = [path.points[i - 1], path.points[i]];
  if (!a || !b) return { ...(path.points[0] ?? { lat: 0, lng: 0 }), bearing: 0 };
  const [from, to] = [path.along[i - 1] ?? 0, path.along[i] ?? 0];
  const t = to > from ? Math.min(1, Math.max(0, (metres - from) / (to - from))) : 0;
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t, bearing: bearing(a, b) };
}

export function stepAt(path: Path, metres: number): { step: Step; inMetres: number } {
  const next = path.steps.find((s) => s.fromM > metres + 1) ?? path.steps.at(-1);
  if (!next) throw new Error("a path has at least one step");
  return { step: next, inMetres: Math.max(0, next.fromM - metres) };
}

function push(heap: [number, number][], item: [number, number]): void {
  let i = heap.push(item) - 1;
  while (i > 0) {
    const up = (i - 1) >> 1;
    const parent = heap[up];
    if (!parent || parent[0] <= item[0]) break;
    heap[i] = parent;
    i = up;
  }
  heap[i] = item;
}
function pop(heap: [number, number][]): [number, number] {
  const top = heap[0];
  const last = heap.pop();
  if (!top || !last) throw new Error("pop from an empty heap");
  if (heap.length === 0) return top;
  let i = 0;
  for (;;) {
    let child = 2 * i + 1;
    const right = heap[child + 1];
    if (right && right[0] < (heap[child]?.[0] ?? Infinity)) child++;
    const c = heap[child];
    if (!c || c[0] >= last[0]) break;
    heap[i] = c;
    i = child;
  }
  heap[i] = last;
  return top;
}
