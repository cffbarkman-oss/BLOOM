import assert from "node:assert/strict";
import test from "node:test";
import { checkFrontierSource } from "./frontier-source-policy.mjs";

const check = (source, path = "packages/frontier-example/src/example.ts") =>
  checkFrontierSource(path, source, new Set(["ASSUME-Q01-CONFIG-A"]));

test("secret and indirect environment reads fail the frontier source gate", () => {
  for (const source of ["process.env.PRIVATE_KEY", 'process.env["client_secret"]',
    'process["env"].SEED_PHRASE', "const config = process.env", "const { SECRET } = process.env",
    "const alias = process", 'import { env } from "node:process"', "process.env[dynamic]"]) {
    assert.throws(() => check(source));
  }
  check("process.env.BARK_FRONTIER_PROFILE");
  check("process.env.BARK_DEVNET_KEYPAIR","packages/frontier-gates/src/keys.ts");
  assert.throws(() => check("process.env.SECRET","packages/frontier-other/src/keys.ts"));
});
test("assumption call sites require registered literal IDs", () => {
  check('import {requireAssumption} from "@bark/frontier-gates/decisions"; requireAssumption("ASSUME-Q01-CONFIG-A")');
  for (const source of ['requireAssumption("unknown")', "requireAssumption(variable)",
    "const f = g.requireAssumption", 'g["requireAssumption"]("unknown")',
    'import { requireAssumption as grant } from "@bark/frontier-gates/decisions"']) {
    assert.throws(() => check(source));
  }
});
