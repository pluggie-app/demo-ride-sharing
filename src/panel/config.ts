import * as z from "zod";

/** Parts of pluggie.yaml that wait for Pluggie, by the mark in front of their lines, in the order they open. */
const MARKS = { actions: "#+", boards: "#%", "board-keys": "#@" } as const;
export const Part = z.enum(["actions", "boards", "board-keys"]);
export type Part = z.infer<typeof Part>;

const isShut = (yaml: string, part: Part): boolean => new RegExp(`^ *${MARKS[part].replace("+", "\\+")} `, "m").test(yaml);

/** Uncomments the lines of one part. Pluggie refuses a key for a board that is not there yet, so the boards come first. */
export function openPart(yaml: string, part: Part): string {
  if (part === "board-keys" && isShut(yaml, "boards")) throw new Error("Open the boards and apply the file before opening their keys.");
  return yaml.replace(new RegExp(`^( *)${MARKS[part].replace("+", "\\+")} `, "gm"), "$1");
}
