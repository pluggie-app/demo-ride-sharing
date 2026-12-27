import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { GeoJSONSource, Map as MapLibre, Marker, StyleSpecification } from "maplibre-gl";
import { SERVICE_AREA, type LatLng } from "../shared/geo";
import type { Path } from "./streets";
import type { Feature } from "geojson";

export interface Pin extends LatLng {
  id: string;
  kind: "from" | "to" | "car" | "idle";
  bearing?: number;
  label: string;
}
interface Props {
  pins: Pin[];
  path?: Path | null;
  /** Dashed: the car's way to the pick-up. */
  approach?: Path | null;
  /** Changes when the view should move to show everything again. */
  fit: string;
  onTap?: (at: LatLng) => void;
  /** Space the panel covers at the foot of the map, in pixels. */
  padBottom?: number;
}

const dark = matchMedia("(prefers-color-scheme: dark)");
const TILES = "https://tiles.openfreemap.org/styles/";
const PAINT = {
  light: { background: "#eef2f0", water: "#bcd8dd", line: "#00573f" },
  dark: { background: "#121a17", water: "#0b2229", line: "#5fd3a8" },
};

async function styleFor(scheme: "light" | "dark"): Promise<StyleSpecification> {
  const res = await fetch(TILES + (scheme === "dark" ? "dark" : "positron"));
  if (!res.ok) throw new Error(`map style: ${res.status}`);
  const style = (await res.json()) as StyleSpecification;
  for (const layer of style.layers) {
    if (layer.type === "background") layer.paint = { "background-color": PAINT[scheme].background };
    if (layer.id === "water" && layer.type === "fill") layer.paint = { "fill-color": PAINT[scheme].water };
  }
  return style;
}

const line = (path: Path | null | undefined): Feature => ({
  type: "Feature",
  properties: {},
  geometry: { type: "LineString", coordinates: path ? path.points.map((p) => [p.lng, p.lat]) : [] },
});

function element(pin: Pin): HTMLElement {
  const el = document.createElement("div");
  el.className = `pin pin-${pin.kind}`;
  el.innerHTML =
    pin.kind === "car" || pin.kind === "idle"
      ? '<svg viewBox="0 0 24 40"><rect class="body" x="2" y="2" width="20" height="36" rx="7"/><path class="glass" d="M5 13q7-4 14 0l-1.5 5h-11zM6.5 29h11l1 4q-6.5 2-13 0z"/></svg>'
      : `<svg viewBox="0 0 28 36"><path class="body" d="M14 35C9 28 1 22 1 13.5a13 13 0 0 1 26 0C27 22 19 28 14 35Z"/><circle class="glass" cx="14" cy="13.5" r="5"/></svg>`;
  el.setAttribute("role", "img");
  return el;
}

/** The live map. Tiles are OpenFreeMap's; the credit stays on screen. */
export function LiveMap({ pins, path = null, approach = null, fit, onTap, padBottom = 0 }: Props): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibre | undefined>(undefined);
  const markers = useRef(new Map<string, Marker>());
  const [ready, setReady] = useState(0);
  const [broken, setBroken] = useState(false);
  const tap = useRef(onTap);
  tap.current = onTap;
  const drawn = useRef({ path, approach });
  drawn.current = { path, approach };

  useEffect(() => {
    let over = false;
    let stop = (): void => undefined;
    const open = async (): Promise<void> => {
      const [lib, style] = await Promise.all([import("maplibre-gl"), styleFor(dark.matches ? "dark" : "light")]);
      if (over || !box.current) return;
      lib.setWorkerUrl("/assets/maplibre-gl-worker.mjs");
      const m = new lib.Map({
        container: box.current,
        style,
        center: [7.4246, 43.7368],
        zoom: 13.4,
        minZoom: 12,
        maxZoom: 18,
        maxBounds: [
          [SERVICE_AREA.west - 0.05, SERVICE_AREA.south - 0.04],
          [SERVICE_AREA.east + 0.05, SERVICE_AREA.north + 0.04],
        ],
        attributionControl: { compact: false },
        dragRotate: false,
      });
      const layers = (): void => {
        const { line: colour } = PAINT[dark.matches ? "dark" : "light"];
        for (const id of ["approach", "path"] as const) {
          m.addSource(id, { type: "geojson", data: line(drawn.current[id]) });
          m.addLayer({
            id,
            type: "line",
            source: id,
            layout: { "line-cap": "round", "line-join": "round" },
            paint: { "line-color": colour, "line-width": id === "path" ? 6 : 4, ...(id === "approach" ? { "line-dasharray": [0.5, 2] } : {}) },
          });
        }
        setReady((n) => n + 1);
      };
      m.on("style.load", layers);
      m.on("click", (e) => tap.current?.({ lat: e.lngLat.lat, lng: e.lngLat.lng }));
      const recolour = (): void => void styleFor(dark.matches ? "dark" : "light").then((s) => m.setStyle(s, { diff: false }));
      dark.addEventListener("change", recolour);
      map.current = m;
      stop = () => {
        dark.removeEventListener("change", recolour);
        markers.current.clear();
        m.remove();
      };
    };
    open().catch((err: unknown) => {
      console.error(err);
      if (!over) setBroken(true);
    });
    return () => {
      over = true;
      stop();
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m || ready === 0) return;
    m.getSource<GeoJSONSource>("path")?.setData(line(path));
    m.getSource<GeoJSONSource>("approach")?.setData(line(approach));
  }, [path, approach, ready]);

  useEffect(() => {
    const m = map.current;
    if (!m || ready === 0) return;
    void import("maplibre-gl").then((lib) => {
      if (map.current !== m) return;
      const seen = new Set(pins.map((p) => p.id));
      for (const [id, marker] of markers.current)
        if (!seen.has(id)) {
          marker.remove();
          markers.current.delete(id);
        }
      for (const pin of pins) {
        let marker = markers.current.get(pin.id);
        if (!marker) {
          const car = pin.kind === "car" || pin.kind === "idle";
          marker = new lib.Marker({ element: element(pin), anchor: car ? "center" : "bottom", rotationAlignment: car ? "map" : "viewport" })
            .setLngLat([pin.lng, pin.lat])
            .addTo(m);
          markers.current.set(pin.id, marker);
        }
        marker.setLngLat([pin.lng, pin.lat]);
        marker.setRotation(pin.bearing ?? 0);
        marker.getElement().setAttribute("aria-label", pin.label);
      }
    });
  }, [pins, ready]);

  useEffect(() => {
    const m = map.current;
    const shown = [...pins, ...(path?.points ?? []), ...(approach?.points ?? [])];
    if (!m || ready === 0 || shown.length === 0) return;
    const lats = shown.map((p) => p.lat);
    const lngs = shown.map((p) => p.lng);
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    m.fitBounds(
      [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)],
      ],
      { padding: { top: 70, left: 50, right: 50, bottom: 50 + padBottom }, maxZoom: 15.5, duration: still ? 0 : 700 },
    );
  }, [fit, ready, padBottom]);

  return (
    <div class="map" role="region" aria-label="Map of Monaco">
      <div class="map-canvas" ref={box} />
      {broken && (
        <p class="map-note" role="status">
          The map did not load. Everything else still works.
        </p>
      )}
    </div>
  );
}
