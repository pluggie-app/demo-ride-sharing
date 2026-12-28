import { readFileSync, writeFileSync } from "node:fs";
import { Part, openPart } from "../src/panel/config";

const part = Part.parse(process.argv[2]);
const file = new URL("../pluggie.yaml", import.meta.url);
writeFileSync(file, openPart(readFileSync(file, "utf8"), part));
console.log(`pluggie.yaml now has the panel's ${part}. Plan it, then apply it.`);
