import { readFileSync, writeFileSync } from "node:fs";
import { withActions } from "../src/panel/config";

const file = new URL("../pluggie.yaml", import.meta.url);
writeFileSync(file, withActions(readFileSync(file, "utf8")));
console.log("pluggie.yaml now has the panel's actions. Plan it, then apply it.");
