import { readFileSync } from "node:fs";
import * as z from "zod";
import { COLLECTIONS, LEDGER_ACCOUNTS } from "../src/server/collections";
import { createGateway, PluggieError } from "../src/server/gateway";
import { PANEL_COLLECTIONS } from "../src/panel/collections";
import { seed, seedTables } from "../src/panel/seed";

/** Creates the collections and ledger accounts in your own environment. Running it again changes nothing. */
const env = z.object({ PLUGGIE_API_URL: z.url(), PLUGGIE_TOKEN: z.string().min(1) }).parse(process.env);
const pluggie = createGateway({ baseUrl: env.PLUGGIE_API_URL, token: env.PLUGGIE_TOKEN });

for (const collection of [...COLLECTIONS, ...PANEL_COLLECTIONS]) {
  await pluggie.mcp("define_collection", { ...collection }, z.unknown());
  console.log(`collection ${collection.name}`);
}
for (const account of LEDGER_ACCOUNTS) {
  try {
    await pluggie.svc("ledger", "POST", "/accounts", account, z.unknown());
    console.log(`account ${account.key}`);
  } catch (err) {
    if (!(err instanceof PluggieError) || err.status !== 409) throw err;
    console.log(`account ${account.key} is already there`);
  }
}
const today = new Date();
const made = await seed(pluggie, seedTables(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), today.getUTCHours())));
for (const [collection, rows] of Object.entries(made)) console.log(`${collection}: ${rows} sample rows added`);

const fn = await pluggie.mcp("deploy_function", { name: "staff-action", code: readFileSync("dist-functions/staff-action.js", "utf8"), public: false, timeoutMs: 30_000 }, z.object({ version: z.number() }));
console.log(`staff-action: version ${fn.version} deployed`);
