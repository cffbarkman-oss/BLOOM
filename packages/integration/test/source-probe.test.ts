import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";

// Exercise the exact helper used by the manual bibliography tool with injected responses.
const { probeSource, sourceDisplay } = await import(pathToFileURL(join(process.cwd(), "scripts/source-probe.mjs")).href);

test("AUD-127 checks approved public sources using headers only", async () => {
  const called: string[] = [];
  let cancelled = 0;
  const fetcher = async (url: string, options: RequestInit) => {
    called.push(url);
    assert.equal(options.redirect, "manual");
    return {
      status: 200,
      headers: new Headers(),
      body: { cancel: async () => { cancelled += 1; } },
      arrayBuffer: () => assert.fail("a status probe must not buffer a body"),
    };
  };
  assert.deepEqual(await probeSource("https://docs.raydium.io/user-flows/launchlab-overview", { fetcher }),
    { outcome: "ok", status: 200 });
  assert.equal(called.length, 1);
  assert.equal(cancelled, 1);
});

test("AUD-127 source policy follows reviewed same-origin document moves only", async () => {
  const called: string[] = [];
  const fetcher = async (url: string) => {
    called.push(url);
    return {
      status: called.length === 1 ? 302 : 200,
      headers: new Headers({ location: "/new-document" }),
      body: null,
    };
  };
  assert.deepEqual(await probeSource("https://docs.raydium.io/old-document", { fetcher }),
    { outcome: "ok", status: 200 });
  assert.deepEqual(called, ["https://docs.raydium.io/old-document", "https://docs.raydium.io/new-document"]);
  const notReviewed = await probeSource("https://example.org/document", { fetcher });
  assert.equal(notReviewed.outcome, "dead");
  assert.equal(called.length, 2);
  assert.equal(sourceDisplay("https://docs.raydium.io/document"), "https://docs.raydium.io/…");
});

test("AUD-127 a document move across origins is reported for review", async () => {
  let calls = 0;
  const fetcher = async () => {
    calls += 1;
    return { status: 302, headers: new Headers({ location: "https://github.com/documentation" }), body: null };
  };
  const result = await probeSource("https://docs.raydium.io/document", { fetcher });
  assert.deepEqual(result, { outcome: "dead", status: 0, error: "redirect requires review" });
  assert.equal(calls, 1);
});
