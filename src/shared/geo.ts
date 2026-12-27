export interface LatLng {
  lat: number;
  lng: number;
}

/** The part of the map Pluggie Geo routes in. Outside it, Geo snaps to the edge and answers wrongly. */
export const SERVICE_AREA = { south: 43.7235, west: 7.4085, north: 43.7515, east: 7.4405 } as const;

export const inServiceArea = (p: LatLng): boolean =>
  p.lat >= SERVICE_AREA.south &&
  p.lat <= SERVICE_AREA.north &&
  p.lng >= SERVICE_AREA.west &&
  p.lng <= SERVICE_AREA.east;

const EARTH_M = 6_371_000;
const rad = (deg: number): number => (deg * Math.PI) / 180;

/** Great-circle distance in metres. */
export function metresBetween(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.sqrt(h));
}
