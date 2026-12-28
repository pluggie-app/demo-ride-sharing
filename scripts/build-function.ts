import { build } from "esbuild";

/** Bundles the panel's Function into the one module Pluggie Functions runs. */
await build({ entryPoints: ["functions/staff-action.ts"], bundle: true, minify: true, format: "esm", target: "es2022", platform: "neutral", mainFields: ["module", "main"], outfile: "dist-functions/staff-action.js", logLevel: "info" });
