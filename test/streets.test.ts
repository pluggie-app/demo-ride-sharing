import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { metresBetween } from "../src/shared/geo";
import { PLACES } from "../src/shared/places";
import { StreetFile, Streets, pointAlong, stepAt } from "../src/web/streets";

const streets = new Streets(StreetFile.parse(JSON.parse(await readFile("data/streets.json", "utf8"))));

describe("the street network", () => {
  it("joins every pair of places with a path that starts and ends near them", () => {
    for (const from of PLACES)
      for (const to of PLACES) {
        if (from === to) continue;
        const path = streets.path(from, to);
        const [first, last] = [path.points[0], path.points.at(-1)];
        if (!first || !last) throw new Error(`${from.name} to ${to.name} has no points`);
        expect(metresBetween(first, from), from.name).toBeLessThan(250);
        expect(metresBetween(last, to), to.name).toBeLessThan(250);
        expect(path.metres).toBeGreaterThanOrEqual(metresBetween(first, last) - 1);
        expect(path.steps.at(-1)?.turn).toBe("arrive");
      }
  });

  it("moves along a path and counts down to the next turn", () => {
    const [from, to] = [PLACES[0], PLACES[1]];
    if (!from || !to) throw new Error("no places");
    const path = streets.path(from, to);
    const half = pointAlong(path, path.metres / 2);
    expect(metresBetween(half, path.points[0] ?? half)).toBeGreaterThan(0);
    const near = stepAt(path, 0);
    const later = stepAt(path, near.inMetres / 2);
    expect(later.step).toBe(near.step);
    expect(later.inMetres).toBeCloseTo(near.inMetres / 2, 0);
    expect(stepAt(path, path.metres).step.turn).toBe("arrive");
  });
});
