import type { LatLng } from "./geo";

export interface Place extends LatLng {
  id: string;
  name: string;
  area: string;
}

/** Well-known spots offered before anybody types. Positions come from OpenStreetMap. */
export const PLACES: readonly Place[] = [
  { id: "station", name: "Gare de Monaco", area: "La Condamine", lat: 43.73677, lng: 7.42107 },
  { id: "casino", name: "Casino de Monte-Carlo", area: "Monte-Carlo", lat: 43.73916, lng: 7.42802 },
  { id: "palace", name: "Palais princier", area: "Monaco-Ville", lat: 43.73131, lng: 7.42125 },
  { id: "museum", name: "Musée océanographique", area: "Monaco-Ville", lat: 43.73106, lng: 7.42569 },
  { id: "forum", name: "Grimaldi Forum", area: "Larvotto", lat: 43.74398, lng: 7.43192 },
  { id: "larvotto", name: "Larvotto beach", area: "Larvotto", lat: 43.74723, lng: 7.43468 },
  { id: "market", name: "Marché de la Condamine", area: "La Condamine", lat: 43.73263, lng: 7.41953 },
  { id: "garden", name: "Jardin Exotique", area: "Jardin Exotique", lat: 43.73128, lng: 7.41417 },
  { id: "hospital", name: "Centre hospitalier Princesse Grace", area: "Jardin Exotique", lat: 43.73029, lng: 7.41096 },
  { id: "stadium", name: "Stade Louis II", area: "Fontvieille", lat: 43.72757, lng: 7.41546 },
  { id: "heliport", name: "Héliport de Monaco", area: "Fontvieille", lat: 43.72592, lng: 7.41972 },
];

/** Where a driver waits when no position is known. */
export const STANDS: readonly LatLng[] = [
  { lat: 43.73677, lng: 7.42107 },
  { lat: 43.73916, lng: 7.42802 },
  { lat: 43.74398, lng: 7.43192 },
  { lat: 43.72757, lng: 7.41546 },
];
