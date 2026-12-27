import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { createApi } from "../src/server/api";
import { Office } from "../src/server/office";
import { PeopleDesk } from "../src/server/people-desk";
import { Rides } from "../src/server/rides";
import { Sessions } from "../src/server/session";
import { Support } from "../src/server/support";
import { FakePluggie } from "../test/fake";
import { buildSite } from "./build";

/** The whole site on this computer, with an in-memory Pluggie. Nothing leaves the machine except map tiles. */
const PORT = Number(process.env["PORT"] ?? 8788);
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

await buildSite();
const pluggie = new FakePluggie(() => new Promise((r) => setTimeout(r, 120)));
const rides = new Rides(pluggie);
const support = Support.over(pluggie, rides);
const api = createApi({
  rides,
  support,
  desk: PeopleDesk.over(pluggie, support),
  office: Office.over(pluggie, support),
  sessions: new Sessions("a session key for this computer only"),
  log: (line) => console.error(line),
});

createServer((req, res) => {
  const answer = async (): Promise<void> => {
    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
    if (url.pathname.startsWith("/api/")) {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c as Uint8Array));
      const headers = Object.entries(req.headers).filter((h): h is [string, string] => typeof h[1] === "string");
      const out = await api(new Request(url, { method: req.method ?? "GET", headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }));
      res.writeHead(out.status, Object.fromEntries(out.headers));
      res.end(Buffer.from(await out.arrayBuffer()));
      return;
    }
    const path = normalize(url.pathname).replaceAll("\\", "/");
    const file = path === "/" ? "/index.html" : extname(path) ? path : `${path}.html`;
    const found = await readFile(join("public", file)).catch(() => null);
    res.writeHead(found ? 200 : 404, { "content-type": found ? (TYPES[extname(file)] ?? "application/octet-stream") : "text/html; charset=utf-8" });
    res.end(found ?? (await readFile("public/404.html")));
  };
  answer().catch((err: unknown) => {
    console.error(err);
    res.writeHead(500).end();
  });
}).listen(PORT, () => console.log(`Wayfare on http://localhost:${PORT}`));
