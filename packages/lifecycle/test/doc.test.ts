import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("lifecycle diagram and requirements doc are current", () => {
  const script = fileURLToPath(new URL("../../../../scripts/lifecycle-doc.mjs", import.meta.url));
  execFileSync(process.execPath, [script, "--check"], { encoding: "utf8" });
});
