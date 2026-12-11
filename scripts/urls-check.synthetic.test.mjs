import assert from "node:assert/strict";
import { test } from "node:test";
import { urlInventory } from "./urls-check.mjs";

// Synthetic Markdown only; nothing is fetched. With no bibliography and no allowlist, every host the
// parser reads comes back as one "neither ... nor ..." problem, so the problems name the parsed hosts.
const doc = "docs/synthetic.md";
const hostsIn = (text, allow = []) => {
  const read = (file) => (file === doc ? text : undefined);
  return urlInventory([doc], read, new Set(), allow).problems;
};
const unlisted = (host) => host + " is named in " + doc + " but is neither a bibliography host nor an allowlisted exception";

test("urls gate: a backticked URL or an empty port yields the bare host", () => {
  assert.deepEqual(hostsIn("The default base URL stays `https://api.jup.ag`."), [unlisted("api.jup.ag")]);
  assert.deepEqual(hostsIn("It accepts `https://api.mainnet-beta.solana.com`\nand more."), [unlisted("api.mainnet-beta.solana.com")]);
  assert.deepEqual(hostsIn("the only endpoint is `http://127.0.0.1:<port>`,"), [unlisted("127.0.0.1")]);
  assert.deepEqual(hostsIn("`http://localhost:`"), [unlisted("localhost")]);

  // Unchanged behaviour: a real port stays part of the host, a path or query is cut, and the existing
  // trailing punctuation strip still applies.
  assert.deepEqual(hostsIn("run `http://127.0.0.1:8899/` first"), [unlisted("127.0.0.1:8899")]);
  assert.deepEqual(hostsIn("see https://api.jup.ag/v6/quote?x=1, then"), [unlisted("api.jup.ag")]);
  assert.deepEqual(hostsIn("(https://example.org.)"), [unlisted("example.org")]);

  // A bare allowlist entry now covers the backticked form, and a quirk entry kept beside it is stale.
  const entry = (host) => ({ host, reason: "synthetic allowlist entry", namedIn: doc });
  assert.deepEqual(hostsIn("`https://api.jup.ag`", [entry("api.jup.ag")]), []);
  assert.deepEqual(hostsIn("`https://api.jup.ag`", [entry("api.jup.ag"), entry("api.jup.ag`")]),
    ["allowlist entry matches nothing: api.jup.ag`"]);
  assert.deepEqual(hostsIn("`http://127.0.0.1:<port>`", [entry("127.0.0.1:")]),
    [unlisted("127.0.0.1"), "allowlist entry matches nothing: 127.0.0.1:"]);
});
