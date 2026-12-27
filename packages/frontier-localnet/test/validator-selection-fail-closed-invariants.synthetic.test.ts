import assert from "node:assert/strict";
import { createHash as nodeHash } from "node:crypto";
import { registerHooks } from "node:module";
import { delimiter, join, resolve } from "node:path";
import test, { before, beforeEach } from "node:test";

type Selection = typeof import("../src/selection.js");
let selection: Selection;

// Only this copy of selection imports the in-memory operations exported below.
// Load it after this module finishes evaluating. Never patch shared builtins.
async function fixture(simulatePin = false): Promise<Selection> {
  const url = import.meta.resolve("../src/selection.js") + "?synthetic=" + simulatePin;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === url && (specifier === "node:fs" || (simulatePin && specifier === "node:crypto"))) {
        return { url: import.meta.url, shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  try { return await import(url); } finally { hooks.deregister(); }
}

before(async () => { selection = await fixture(); });

const cache = resolve("/synthetic/cache");
const name = "solana-test-validator";
const cached = (version: string) => join(cache, version, "solana-release", "bin", name);
const first = cached("2.10.0");
const second = cached("2.9.0");
const disabled = cached("2.11.0");
const other = resolve("/synthetic/other", name);
const changed = resolve("/synthetic/changed", name);
const partial = "interrupted";
const alpha = Uint8Array.of(0xff, 0, 1);
const beta = Uint8Array.of(0xff, 0, 2);
const altered = Uint8Array.of(0xff, 0, 1, 0);
const bytes = new Map([
  [first, alpha], [second, beta], [disabled, alpha], [other, beta], [changed, altered],
]);
const aliases = new Map([
  // An empty PATH entry must never discover the working directory's validator.
  [name, second], [join("other", name), other], [join("changed", name), changed],
  [join("alias", name), first], [join("skip", name), disabled],
  [join("bad", "custom"), changed], [join("good", "custom"), first],
]);
const reads: string[] = [];
beforeEach(() => { reads.length = 0; });

export const constants = { X_OK: 1 };
export function readdirSync(dir: string) {
  if (dir !== cache) throw new Error("cache unavailable");
  return ["2.9.0", "2.11.0", "2.10.0"];
}
export function accessSync(path: string, mode: number) {
  const target = aliases.get(path) ?? path;
  if (mode !== constants.X_OK || target === disabled || !bytes.has(target)) throw new Error("not executable");
}
export function realpathSync(path: string) {
  return aliases.get(path) ?? path;
}
export async function* createReadStream(path: string) {
  reads.push(path);
  if (path === partial) {
    yield alpha;
    throw Object.assign(new Error("interrupted"), { code: "EIO" });
  }
  const data = bytes.get(aliases.get(path) ?? path);
  if (!data) throw new Error("unreadable");
  yield data.subarray(0, 2);
  yield data.subarray(2);
}

const sum = (data: Uint8Array) => nodeHash("sha256").update(data).digest("hex");
const alphaHash = sum(alpha), betaHash = sum(beta), alteredHash = sum(altered);
// Only fixture(true) substitutes the reviewed digest for one complete synthetic image.
export function createHash(algorithm: string) {
  const hash = nodeHash(algorithm);
  return {
    update(chunk: Uint8Array) { hash.update(chunk); },
    digest(encoding: "hex") {
      const actual = hash.digest(encoding);
      return actual === alphaHash ? selection.approvedValidators[0] : actual;
    },
  };
}

const refused = (path: string, digest: string) => path + ": SHA-256 " + digest + " is not an approved validator";
const interrupted = partial + ": cannot be read (EIO)";
const noProbe = async (path: string) => assert.fail("unexpected probe of " + path);

function failure(kind: "unapproved" | "missing" | "blocked", reasons: string[]) {
  return (error: unknown) => {
    const type = kind === "unapproved" ? selection.ValidatorNotApproved : selection.ToolchainUnavailable;
    assert.ok(error instanceof selection.ToolchainUnavailable);
    assert.equal(error.constructor, type);
    assert.equal(error.name, type.name);
    assert.equal(error.kind, kind === "unapproved" ? "missing" : kind);
    assert.deepEqual(error.reasons, reasons);
    assert.equal(error.message, reasons.join("\n"));
    return true;
  };
}

test("cache versions descend numerically before PATH and skip nonexecutables", () => {
  const path = ["changed", "other"].join(delimiter);
  assert.deepEqual(selection.candidates("", cache, path), [first, second, changed, other]);
});

test("aliases across cache and PATH keep the first canonical position", () => {
  const path = ["other", "", "alias", "other", "changed", "alias"].join(delimiter);
  assert.deepEqual(selection.candidates("", cache, path), [first, second, other, changed]);
  assert.deepEqual(selection.candidates("", "absent", path), [other, first, changed]);
});

test("unreadable cache preserves PATH order and skips disabled aliases", () => {
  const path = ["skip", "unknown", "changed", "alias"].join(delimiter);
  assert.deepEqual(selection.candidates("", "absent", path), [changed, first]);
});

test("empty search entries and missing cache produce no candidates", async () => {
  for (const path of ["", delimiter.repeat(3)]) {
    const paths = selection.candidates("", "absent", path);
    assert.deepEqual(paths, []);
    await assert.rejects(selection.select(paths, noProbe), failure("missing", ["no executable candidates"]));
  }
  assert.deepEqual(reads, []);
});

test("explicit bare name stops at the first executable even when refused", async () => {
  const paths = selection.candidates("custom", cache, ["unknown", "bad", "good"].join(delimiter));
  assert.deepEqual(paths, [changed]);
  await assert.rejects(selection.select(paths, noProbe, [alphaHash]), failure("unapproved", [refused(changed, alteredHash)]));
  assert.deepEqual(reads, [changed]);
});

test("explicit nonexecutable still reaches the probe if readable and approved", async () => {
  // An explicit miss retains its path. Selection checks bytes, leaving execution to the probe.
  const paths = selection.candidates(disabled, cache, "alias");
  assert.deepEqual(paths, [disabled]);
  const calls: string[] = [];
  await assert.rejects(selection.select(paths, async path => {
    calls.push(path);
    throw new selection.ToolchainUnavailable(["permission denied"]);
  }, [alphaHash]), failure("blocked", [disabled + ": permission denied"]));
  assert.deepEqual(calls, [disabled]);
});

test("default approvals admit only the simulated pinned digest", async () => {
  const pinned = await fixture(true);
  const calls: string[] = [];
  const probe = async (path: string) => { calls.push(path); return path; };
  assert.equal(await pinned.select([changed, second, first, other], probe), first);
  assert.deepEqual(calls, [first]);
  assert.deepEqual(reads, [changed, second, first]);
  await assert.rejects(pinned.select([first], noProbe, []), pinned.ValidatorNotApproved);
});

test("empty approvals reject every readable occurrence in order", async () => {
  await assert.rejects(selection.select([second, first, second], noProbe, []), failure("unapproved", [
    refused(second, betaHash), refused(first, alphaHash), refused(second, betaHash),
  ]));
});

test("digest comparisons reject prefixes, case changes and trailing whitespace", async () => {
  for (const near of [alphaHash.slice(0, -1), alphaHash.toUpperCase(), alphaHash + " "]) {
    await assert.rejects(selection.select([first], noProbe, [near]), failure("unapproved", [refused(first, alphaHash)]));
  }
});

test("identical inputs repeat the first success despite reversed duplicate approvals", async () => {
  const paths = [changed, first, second];
  const approved = Object.freeze([betaHash, betaHash, alphaHash]);
  const calls: string[] = [];
  const probe = async (path: string) => { calls.push(path); return { path }; };
  for (let run = 0; run < 2; run++) {
    assert.deepEqual(await selection.select(paths, probe, approved), { path: first });
  }
  assert.deepEqual(paths, [changed, first, second]);
  assert.deepEqual(calls, [first, first]);
  assert.deepEqual(reads, [changed, first, changed, first]);
});

test("changing candidate order changes the winner even for identical bytes", async () => {
  for (const paths of [[other, second], [second, other]]) {
    const expected = paths[0];
    assert.equal(await selection.select(paths, async path => path, [betaHash]), expected);
  }
  assert.deepEqual(reads, [other, second]);
});

test("a failed stream cannot approve its otherwise approved prefix", async () => {
  await assert.rejects(selection.select([partial, "absent"], noProbe, [alphaHash]), failure("missing", [
    interrupted, "absent: cannot be read (error)",
  ]));
});

test("unapproved beats unreadable when no probe ran", async () => {
  await assert.rejects(selection.select([partial, changed, partial], noProbe, [alphaHash]), failure("unapproved", [
    interrupted, refused(changed, alteredHash), interrupted,
  ]));
});

test("a missing approved probe prevents a later refusal masking it", async () => {
  await assert.rejects(selection.select([first, changed], async () => {
    throw new selection.ToolchainUnavailable(["dependency missing"], "missing");
  }, [alphaHash]), failure("missing", [first + ": dependency missing", refused(changed, alteredHash)]));
});

test("blocked persists across later missing probes with ordered reasons", async () => {
  const calls: string[] = [];
  await assert.rejects(selection.select([first, changed, partial, second], async path => {
    calls.push(path);
    if (path === first) throw new selection.ToolchainUnavailable(["port busy", "denied"]);
    throw new selection.ToolchainUnavailable(["loader absent"], "missing");
  }, [alphaHash, betaHash]), failure("blocked", [
    first + ": port busy", first + ": denied", refused(changed, alteredHash), interrupted, second + ": loader absent",
  ]));
  assert.deepEqual(calls, [first, second]);
});

test("direct duplicate paths are hashed and probed again after blockage", async () => {
  // Only candidates deduplicates. Direct callers can supply the same path twice.
  const calls: string[] = [];
  const result = await selection.select([first, first, second], async path => {
    calls.push(path);
    if (calls.length === 1) throw new selection.ToolchainUnavailable(["busy"]);
    return path;
  }, [alphaHash, betaHash]);
  assert.equal(result, first);
  assert.deepEqual(calls, [first, first]);
  assert.deepEqual(reads, [first, first]);
});

test("changed bytes lose approval on retry before fallback", async t => {
  const replacement = resolve("/synthetic/replacement");
  bytes.set(replacement, alpha);
  t.after(() => { bytes.delete(replacement); });
  const calls: string[] = [];
  const result = await selection.select([replacement, replacement, second], async path => {
    calls.push(path);
    if (path === replacement) {
      bytes.set(replacement, altered);
      throw new selection.ToolchainUnavailable(["busy"]);
    }
    return path;
  }, [alphaHash, betaHash]);
  assert.equal(result, second);
  assert.deepEqual(calls, [replacement, second]);
  assert.deepEqual(reads, [replacement, replacement, second]);
});

test("a lookalike toolchain error aborts fallback unchanged", async () => {
  const impostor = Object.assign(new Error("probe failed"), {
    name: "ToolchainUnavailable", kind: "blocked", reasons: ["spoofed"],
  });
  await assert.rejects(selection.select([first, second], async () => { throw impostor; }, [alphaHash, betaHash]),
    error => error === impostor);
  assert.deepEqual(reads, [first]);
});
