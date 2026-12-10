import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// AUD-187 is a documentation fix only. This test preserves the stated
// integration requirements; it does not assert that a host implements them.
test("AUD-187 embed integration guidance retains server-only and browser framing requirements", () => {
  const doc = readFileSync(new URL("../../../../docs/embed-widget.md", import.meta.url), "utf8");
  const heading = "## Server-only verification and browser framing (future integration)";
  const section = doc.split(heading)[1];
  assert.ok(section, "future integration trust boundary must be documented");
  const guidance = section.split("\n## ")[0]!.replace(/\s+/g, " ");
  assert.match(guidance, /signing\/verification material exclusively in the approved server service/);
  assert.match(guidance, /short-lived signed URL \(a scoped, read-only bearer token\)/);
  assert.match(guidance, /exclusive expiry against a trusted server clock/);
  assert.match(guidance, /Content-Security-Policy: frame-ancestors/);
  assert.match(guidance, /frame-ancestors 'none'` for errors, unknown policy/);
  assert.match(guidance, /Cache-Control: no-store/);
  assert.match(guidance, /loaded-frame expiry and revocation behavior/);
  assert.match(guidance, /No embed HTTP route or browser framing implementation exists yet/);
});
