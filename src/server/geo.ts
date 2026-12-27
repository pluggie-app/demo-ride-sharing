import * as z from "zod";
import type { Gateway } from "./gateway";
import { inServiceArea, metresBetween, type LatLng } from "../shared/geo";
import { RideError } from "../core/errors";

const Point = z.object({ lat: z.number(), lng: z.number() });
const Address = z.object({ line1: z.string().nullish(), city: z.string().nullish(), country: z.string().nullish() });
const Candidate = z.object({ location: Point, address: Address, label: z.string() });

export interface Route {
  distanceM: number;
  durationS: number;
}
export interface FoundPlace extends LatLng {
  name: string;
  area: string;
}

const toPlace = (c: z.infer<typeof Candidate>): FoundPlace => {
  const parts = c.label.split(",").map((p) => p.trim());
  const name = parts[0] ?? c.label;
  // A bare house number says nothing on its own.
  const isNumber = /^\d+\s?\w{0,3}$/.test(name);
  return {
    name: isNumber && parts[1] ? `${name} ${parts[1]}` : name,
    area: parts.slice(isNumber ? 2 : 1).filter((p) => p !== "Monaco" && !/^\d{5}$/.test(p)).slice(0, 2).join(", "),
    ...c.location,
  };
};

export class Geo {
  constructor(private readonly gateway: Gateway) {}

  async route(from: LatLng, to: LatLng): Promise<Route> {
    if (!inServiceArea(from) || !inServiceArea(to)) throw new RideError("outside_area");
    const route = await this.gateway.svc(
      "geo",
      "POST",
      "/route",
      { from, to },
      z.object({ distanceM: z.number(), durationS: z.number() }),
    );
    // Geo snaps a point it has no road for; a road shorter than the straight line gives that away.
    if (route.distanceM < metresBetween(from, to) * 0.8 - 150) throw new RideError("outside_area");
    return { distanceM: Math.round(route.distanceM), durationS: Math.round(route.durationS) };
  }

  async search(query: string): Promise<FoundPlace[]> {
    const { candidates } = await this.gateway.svc(
      "geo",
      "POST",
      "/geocode",
      { query },
      z.object({ candidates: z.array(Candidate) }),
    );
    const seen = new Set<string>();
    return candidates
      .filter((c) => inServiceArea(c.location) && (c.address.country ?? "MC") === "MC")
      .map(toPlace)
      .filter((p) => !seen.has(`${p.name}|${p.area}`) && seen.add(`${p.name}|${p.area}`))
      .slice(0, 6);
  }

  async nameOf(at: LatLng): Promise<FoundPlace> {
    if (!inServiceArea(at)) throw new RideError("outside_area");
    const { candidate } = await this.gateway.svc(
      "geo",
      "POST",
      "/reverse",
      { at },
      z.object({ candidate: Candidate.nullable() }),
    );
    return candidate ? { ...toPlace(candidate), ...at } : { name: "Pin on the map", area: "", ...at };
  }
}
