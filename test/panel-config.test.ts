import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import * as z from "zod";
import { PANEL_COLLECTIONS } from "../src/panel/collections";
import { withActions } from "../src/panel/config";
import { ACTIONS } from "../src/panel/decide";

const Names = z.array(z.string());
const Action = z.object({ name: z.string(), when: z.array(z.object({ field: z.string(), value: z.union([z.string(), Names]) })), run: z.object({ kind: z.literal("function"), function: z.literal("staff-action") }) });
const Resource = z.object({
  columns: Names,
  filters: Names,
  sort: z.object({ field: z.string() }),
  form: z.object({ sections: z.array(z.object({ fields: Names })) }).optional(),
  actions: z.array(Action).default([]),
});
const Page = z.object({ page: z.string(), resource: Resource.optional() });
const Config = z.strictObject({
  version: z.literal(1),
  panels: z.strictObject({
    panelRoles: z.record(z.string(), z.object({ keys: Names })),
    panels: z.object({ operations: z.object({ access: z.object({ roles: Names }), landing: Page, sidebar: z.array(z.union([z.object({ children: z.array(Page) }), Page])) }) }),
  }),
});
const PREFIX = "core.content.";
const text = readFileSync("pluggie.yaml", "utf8");
const today = Config.parse(parse(text));
const later = Config.parse(parse(withActions(text)));
const pagesOf = (config: z.infer<typeof Config>) => config.panels.panels.operations.sidebar.flatMap((i) => ("children" in i ? i.children : [i]));
const keysOf = (config: z.infer<typeof Config>, role: string) => config.panels.panelRoles[role]?.keys ?? [];

describe("the panel's file", () => {
  it("shows the company's books only, by fields they have", () => {
    for (const { page, resource } of pagesOf(later)) {
      if (page === "core.audit") continue;
      const collection = PANEL_COLLECTIONS.find((c) => PREFIX + c.name === page);
      if (!collection || !resource) throw new Error(`${page} is not one of the books`);
      const fields = new Map(collection.fields.map((f) => [f.name, f]));
      const named = [...resource.columns, ...resource.filters, resource.sort.field, ...(resource.form?.sections.flatMap((s) => s.fields) ?? []), ...resource.actions.flatMap((a) => a.when.map((w) => w.field))];
      for (const name of named) expect(fields.has(name) && !fields.get(name)?.hidden, `${page} ${name}`).toBe(true);
      for (const { field, value } of resource.actions.flatMap((a) => a.when)) {
        const about = fields.get(field);
        for (const v of [value].flat()) expect(about?.type === "enum" && about.options.includes(v), `${page} ${field} ${v}`).toBe(true);
      }
    }
  });

  it("only lets people look until the panel guards the read-only fields", () => {
    for (const role of today.panels.panels.operations.access.roles) for (const key of keysOf(today, role)) expect(key).toMatch(/\.view$/);
  });

  it("has a button for every rule, and each button a role that may press it", () => {
    const buttons = pagesOf(later).flatMap(({ page, resource }) => (resource?.actions ?? []).map((a) => `${page}.${a.name}`));
    const rules = Object.entries(ACTIONS).flatMap(([subject, actions]) => Object.keys(actions).map((name) => `${PREFIX}ops_${subject}.${name}`));
    expect(buttons.sort()).toEqual(rules.sort());
    const granted = new Set(Object.keys(later.panels.panelRoles).flatMap((role) => keysOf(later, role)));
    for (const button of buttons) expect(granted.has(button), button).toBe(true);
  });

  it("keeps large refunds and drivers away from support", () => {
    const support = keysOf(later, "support-agent").join(" ");
    expect(support).not.toMatch(/Any|approve|suspend|drivers\.edit|payouts|audit/);
    expect(keysOf(later, "finance").join(" ")).not.toMatch(/\.edit|\.create|drivers/);
  });

  it("opens on a page every role may see", () => {
    const { access, landing } = today.panels.panels.operations;
    for (const role of access.roles) expect(keysOf(today, role)).toContain(`${landing.page}.view`);
  });
});
