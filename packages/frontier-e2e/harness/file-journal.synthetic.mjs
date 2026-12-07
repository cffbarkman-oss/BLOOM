// Test-only file adapter. Each numbered link is an immutable transaction commit.
// Competing writers that lose publication must reopen both contracts and retry.
import { requireAssumption, requireDecision } from "@bark/frontier-gates/decisions";
import { profile } from "@bark/frontier-gates/profile";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { link, open, readFile, readdir, unlink } from "node:fs/promises";
import { join } from "node:path";
if (profile !== "test") requireDecision(requireAssumption("DECISION-Q08-FRONTIER-PACKAGES").question);

const decode = value => JSON.parse(value, (_, v) => v && typeof v === "object" && "integer" in v ? BigInt(v.integer) : v);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
export const framePath = (dir, seq) => join(dir, seq + ".synthetic.frame");
export async function readFrames(dir, expectedHashes) {
  const count = (await readdir(dir)).filter(name => /^\d+\.synthetic\.frame$/.test(name)).length;
  const frames = [], hashes = [];
  for (let seq = 0; seq < count; seq++) {
    const bytes = await readFile(framePath(dir, seq));
    assert.equal(bytes.at(-1), 10, "torn frame");
    const { checksum, body } = JSON.parse(bytes);
    assert.equal(hash(body), checksum, "frame integrity");
    const frame = decode(body);
    assert.equal(frame.parent, hashes.at(-1) ?? null);
    assert.equal(frame.seq, seq);
    assert.equal(frame.synthetic, true);
    assert.equal(frame.profile, "test");
    hashes.push(checksum);
    frames.push(frame);
  }
  assert.deepEqual(hashes.slice(0, expectedHashes.length), expectedHashes, "acknowledged prefix missing or changed");
  return { frames, hashes };
}

export async function publish(dir, seq, body, hook) {
  const data = Buffer.from(JSON.stringify({ synthetic: true, profile: "test", checksum: hash(body), body }) + "\n");
  const tmp = join(dir, randomUUID() + ".synthetic.stage");
  const fd = await open(tmp, "wx");
  try {
    const split = Math.floor(data.length / 2);
    await fd.writeFile(data.subarray(0, split));
    await hook("partial");
    await fd.writeFile(data.subarray(split));
    await fd.sync();
  } finally { await fd.close(); }
  try {
    await link(tmp, framePath(dir, seq));
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    await unlink(tmp);
    return false;
  }
  await hook("published");
  await unlink(tmp);
  return true;
}
