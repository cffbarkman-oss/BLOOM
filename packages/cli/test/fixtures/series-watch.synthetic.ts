import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../../src/main.js", import.meta.url));
export const FIRST_AT = "2026-11-19T15:00:00.000Z";

/** Run the real CLI against a scripted response for each five-second sampling tick. */
export function runSeriesWatch(args: string[], responses: Record<string, object[]>) {
  const mock = `
    let elapsed = 0;
    Date.now = () => ${Date.parse(FIRST_AT)} + elapsed;
    Object.defineProperty(performance, "now", { value: () => elapsed });
    const schedule = globalThis.setTimeout;
    globalThis.setTimeout = (callback, delay, ...args) => {
      // The sampler's five-second sleep advances the fake clock. Provider
      // timeouts are not sampling intervals and retain their original timing.
      if (delay === 5000) { elapsed += delay; delay = 0; }
      return schedule(callback, delay, ...args);
    };
    const responses = ${JSON.stringify(responses)};
    globalThis.fetch = async (input) => {
      const url = new URL(input);
      const response = responses[url.origin + url.pathname]?.[elapsed / 5000];
      if (!response) throw new Error("unexpected synthetic fetch");
      return Response.json({ synthetic: true, ...response });
    };
  `;
  const preload = "data:text/javascript;base64," + Buffer.from(mock).toString("base64");
  const result = spawnSync(process.execPath, ["--import", preload, CLI, ...args], {
    encoding: "utf8", timeout: 10_000, env: {},
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}
