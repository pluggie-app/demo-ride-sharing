/** A visit ends this long after it began, whatever its cookie says, so its rows can then go. */
export const VISIT_MS = 4 * 60 * 60_000;

const SCOPE = /^demo-([0-9a-z]{8})-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The scope names when the visit began: Pluggie's lists cannot be filtered by when a row was made. */
export const newScope = (now: number): string => `demo-${now.toString(36)}-${crypto.randomUUID()}`;

/** Null for a scope that no visit of today's kind has. */
export function startOf(scope: string): number | null {
  const stamp = SCOPE.exec(scope)?.[1];
  return stamp === undefined ? null : parseInt(stamp, 36);
}

export function isOver(scope: string, now: number): boolean {
  const start = startOf(scope);
  return start === null || start + VISIT_MS <= now;
}
