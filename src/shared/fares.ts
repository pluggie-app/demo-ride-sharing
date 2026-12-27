/** Money is whole euro cents everywhere, so nothing is ever a float. */
export const CURRENCY = "eur";

export const TIERS = ["go", "comfort", "xl"] as const;
export type Tier = (typeof TIERS)[number];

export interface TierInfo {
  label: string;
  line: string;
  seats: number;
  base: number;
  perKm: number;
  perMin: number;
  minimum: number;
}

export const TIER_INFO: Record<Tier, TierInfo> = {
  go: { label: "Go", line: "A small electric car", seats: 4, base: 300, perKm: 190, perMin: 40, minimum: 800 },
  comfort: { label: "Comfort", line: "More room, quieter ride", seats: 4, base: 450, perKm: 260, perMin: 55, minimum: 1200 },
  xl: { label: "XL", line: "Six seats and luggage", seats: 6, base: 600, perKm: 340, perMin: 70, minimum: 1600 },
};

/** What Wayfare keeps of each fare, in percent. The rest is the driver's. */
export const PLATFORM_PERCENT = 20;

export function fareFor(tier: Tier, distanceM: number, durationS: number): number {
  const t = TIER_INFO[tier];
  const metered = t.base + (t.perKm * distanceM) / 1000 + (t.perMin * durationS) / 60;
  return Math.max(t.minimum, Math.round(metered / 10) * 10);
}

export function shares(fare: number): { driver: number; platform: number } {
  const platform = Math.round((fare * PLATFORM_PERCENT) / 100);
  return { driver: fare - platform, platform };
}

export const euros = (cents: number): string =>
  new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" }).format(cents / 100);
