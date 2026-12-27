import type { JSX } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Tier } from "../shared/fares";
import type { LatLng } from "../shared/geo";
import { PLACES } from "../shared/places";
import { PlaceField, type Spot } from "./place-field";
import { TierPicker, keepPlan, useQuote } from "./rider";
import { Streets, type Path } from "./streets";
import { Problem, km, mins } from "./ui";

const spot = (id: string): Spot => {
  const p = PLACES.find((x) => x.id === id);
  if (!p) throw new Error(`no place ${id}`);
  return { label: p.name, lat: p.lat, lng: p.lng };
};

/** Draws the way on the street map behind the headline. */
function draw(path: Path): void {
  const svg = document.querySelector<SVGSVGElement>("#city");
  const way = svg?.querySelector<SVGPathElement>("#way");
  if (!svg || !way) return;
  const [west, north, kx, ky] = (svg.dataset["frame"] ?? "").split(" ").map(Number) as [number, number, number, number];
  const xy = (p: LatLng): [number, number] => [(p.lng - west) * kx, (north - p.lat) * ky];
  way.setAttribute("d", `M${path.points.map((p) => xy(p).map((n) => n.toFixed(1)).join(" ")).join("L")}`);
  way.style.animation = "none";
  void way.getBoundingClientRect();
  way.style.animation = "";
  const ends: [string, LatLng | undefined][] = [
    ["#way-from", path.points[0]],
    ["#way-to", path.points.at(-1)],
  ];
  for (const [id, p] of ends) {
    if (!p) continue;
    const [x, y] = xy(p);
    svg.querySelector(id)?.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
  }
}

export function Estimate(): JSX.Element {
  const [from, setFrom] = useState<Spot>(() => spot("station"));
  const [to, setTo] = useState<Spot>(() => spot("museum"));
  const [tier, setTier] = useState<Tier>("go");
  const [streets, setStreets] = useState<Streets | null>(null);
  const { quote, error, retry } = useQuote(from, to);
  useEffect(() => void Streets.load().then(setStreets, console.error), []);
  useEffect(() => {
    if (streets) draw(streets.path(from, to));
  }, [streets, from, to]);
  return (
    <form
      class="estimate"
      onSubmit={(e) => {
        e.preventDefault();
        keepPlan(from, to, tier);
        location.assign("/app");
      }}
    >
      <PlaceField id="from" label="From" value={from} onPick={setFrom} />
      <PlaceField id="to" label="To" value={to} onPick={setTo} />
      {error ? <Problem text={error} retry={retry} /> : <TierPicker quote={quote} value={tier} onChange={setTier} />}
      <button class="button main" type="submit">
        Ride this way
      </button>
      <p class="hint" role="status">
        {quote ? `${km(quote.distanceM)}, about ${mins(quote.durationS)}. Fixed before you go.` : "Working out the fare…"}
      </p>
    </form>
  );
}
