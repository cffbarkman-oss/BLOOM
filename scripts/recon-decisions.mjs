#!/usr/bin/env node
/** Package the canonical owner decision evidence; no runtime repository lookup. */
import { copyFileSync, readFileSync } from "node:fs";

const source = new URL("../docs/frontier/decisions.json", import.meta.url);
const target = new URL("../packages/frontier/dist/src/decisions.json", import.meta.url);
const mode = process.argv[2];
if (process.argv.length !== 3 || !["--write", "--check"].includes(mode)) {
  throw new Error("Use recon-decisions.mjs --write or --check");
}
if (mode === "--write") copyFileSync(source, target);
if (!readFileSync(source).equals(readFileSync(target))) {
  throw new Error("Packaged owner decision register is stale; run npm run build");
}
