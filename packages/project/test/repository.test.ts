import assert from "node:assert/strict";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileRepository, InMemoryRepository, VersionConflictError } from "../src/repository.js";
import type { Repository, VersionedRecord } from "../src/repository.js";
import type { Project } from "../src/types.js";
import { fixture } from "./fixtures/project.synthetic.js";
import { repositoryFixture } from "./fixtures/repository.synthetic.js";

const firstTime = "2026-01-01T00:00:00.000Z";
const secondTime = "2026-01-01T00:01:00.000Z";
const thirdTime = "2026-01-01T00:02:00.000Z";
const fourthTime = "2026-01-01T00:03:00.000Z";

/** Both stores must implement the same observable versioned snapshot contract. */
function repositoryContract(make: (clock: () => string) => Repository<Project>): void {
  let now = firstTime;
  const repo = make(() => now);
  assert.equal(repositoryFixture.synthetic, true);
  const draft = repositoryFixture.project();
  assert.equal(repo.get(draft.id), undefined);
  assert.deepEqual(repo.history(draft.id), []);
  assert.deepEqual(repo.all(), []);

  // Reject updates to missing entities and reject duplicate creates/stale updates.
  assert.throws(() => repo.append(draft, 1), VersionConflictError);
  assert.equal(repo.get(draft.id), undefined);
  for (const expectedVersion of [-1, 0.5, Infinity, NaN]) {
    assert.throws(() => repo.append(draft, expectedVersion), /expected version/);
  }
  assert.throws(() => repo.append({ ...draft, id: "" }, 0), /nonempty/);
  assert.throws(() => repo.append({ ...draft, content: [undefined] } as unknown as Project, 0), /plain data/);
  now = "not-a-timestamp";
  assert.throws(() => repo.append(draft, 0), /Clock/);
  assert.equal(repo.get(draft.id), undefined);
  now = firstTime;
  const created = repo.append(draft, 0);
  assert.deepEqual(created, {
    id: draft.id, revisionId: JSON.stringify([draft.id, 1]), version: 1, recordedAt: firstTime, value: draft,
  });
  assert.deepEqual(repo.get(draft.id), created);
  assert.deepEqual(repo.history(draft.id), [created]);
  assert.throws(() => repo.append(draft, 0), VersionConflictError);

  now = secondTime;
  const tokenAttached: Project = {
    ...draft,
    tokenId: {
      status: "observed", value: { chain: draft.chain, address: "synthetic-token" }, evidence: fixture.evidence,
    },
    fundingBalances: {
      status: "observed", evidence: fixture.evidence,
      value: [{
        id: "synthetic-balance", account: { mode: "paper", id: "synthetic-paper-account" },
        amount: { status: "observed", evidence: fixture.evidence, value: { asset: fixture.fixedSupply.asset, units: 0n } },
      }],
    },
  };
  const second = repo.append(tokenAttached, 1);
  assert.equal(second.id, created.id);
  assert.equal(second.version, 2);
  assert.equal(second.revisionId, JSON.stringify([draft.id, 2]));
  assert.equal(second.recordedAt, secondTime);
  assert.deepEqual(second.value, tokenAttached);
  assert.throws(() => repo.append(draft, 1), VersionConflictError);

  now = thirdTime;
  const independentDraft = repositoryFixture.project();
  const independent: Project = {
    ...independentDraft,
    id: "synthetic-independent",
    supply: {
      ...independentDraft.supply,
      fixedSupply: {
        ...independentDraft.supply.fixedSupply,
        asset: { ...fixture.fixedSupply.asset, projectId: "synthetic-independent" },
      },
    },
  };
  const independentRecord = repo.append(independent, 0);
  now = fourthTime;
  assert.equal(tokenAttached.path.kind, "curve");
  const graduated: Project = {
    ...tokenAttached,
    path: { ...tokenAttached.path,
      poolId: { status: "observed", value: { chain: draft.chain, address: "synthetic-pool" }, evidence: fixture.evidence },
      migrationTime: { status: "observed", value: fourthTime, evidence: fixture.evidence },
    },
  };
  const third = repo.append(graduated, 2);
  assert.equal(third.id, draft.id);
  assert.equal(third.version, 3);
  assert.equal(third.revisionId, JSON.stringify([draft.id, 3]));
  assert.equal(third.recordedAt, fourthTime);
  assert.deepEqual(third.value, graduated);
  assert.deepEqual(repo.get(draft.id), third);
  assert.deepEqual(repo.history(draft.id), [created, second, third]);
  assert.deepEqual(repo.all(), [third, independentRecord]);

  // Old versions are preserved, and missing evidence is not transformed into observed zero.
  const history = repo.history(draft.id);
  assert.deepEqual(history[0].value.tokenId, { status: "unknown" });
  assert.deepEqual(history[0].value.path.poolId, { status: "unknown" });
  assert.deepEqual(history[0].value.fundingBalances, { status: "unknown" });
  assert.deepEqual(history[0].value.beneficiaryInstruction, { status: "unavailable", reason: "synthetic not recorded" });
  assert.deepEqual(history[1].value.tokenId, tokenAttached.tokenId);
  assert.deepEqual(history[1].value.path.poolId, { status: "unknown" });
  assert.deepEqual(history[1].value.fundingBalances, tokenAttached.fundingBalances);
  assert.deepEqual(history[2].value.path.poolId, graduated.path.poolId);
  assert.equal(history[2].value.supply.fixedSupply.units, fixture.fixedSupply.units);
  assert.equal(history[2].value.identity.description, fixture.fixedSupply.units.toString());
  assert.deepEqual(history[2].value.content, ["bigint", fixture.fixedSupply.units.toString()]);

  // A caller cannot rewrite a stored revision via input references or returned snapshot objects.
  Reflect.set(draft.identity, "name", "changed caller input");
  Reflect.set(created.value.identity, "name", "changed append result");
  const latest = repo.get(draft.id);
  assert.ok(latest);
  Reflect.set(latest.value.identity, "name", "changed get result");
  Reflect.set(repo.history(draft.id)[1].value.identity, "name", "changed history result");
  Reflect.set(repo.all()[0].value.identity, "name", "changed all result");
  assert.deepEqual(repo.history(draft.id).map(({ value }) => value.identity.name), Array(3).fill(fixture.identity.name));
  assert.deepEqual(repo.get(independent.id), independentRecord);
}

test("in-memory repository satisfies the shared contract", () => {
  repositoryContract(clock => new InMemoryRepository<Project>(clock));
});

test("file repository satisfies the same shared contract", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-contract-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  repositoryContract(clock => new FileRepository<Project>(join(dir, "project.synthetic.jsonl"), clock));
});

test("file repository appends without rewriting previous bytes and reopens with exact historical values", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-reopen-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "project.synthetic.jsonl");
  const draft = repositoryFixture.project();
  const initial = new FileRepository<Project>(path, () => firstTime);
  const first = initial.append(draft, 0);
  const oldBytes = readFileSync(path);
  if (process.platform !== "win32") assert.equal(statSync(path).mode & 0o077, 0);
  const reopened = new FileRepository<Project>(path, () => secondTime);
  assert.deepEqual(reopened.history(draft.id), [first]);
  assert.equal(reopened.get(draft.id)?.value.supply.fixedSupply.units, fixture.fixedSupply.units);
  assert.equal(reopened.get(draft.id)?.value.identity.description, fixture.fixedSupply.units.toString());
  assert.deepEqual(reopened.get(draft.id)?.value.content, ["bigint", fixture.fixedSupply.units.toString()]);
  const second = reopened.append({ ...draft, templateVersion: "synthetic-v2" }, 1);
  const newBytes = readFileSync(path);
  assert.ok(newBytes.length > oldBytes.length);
  assert.deepEqual(newBytes.subarray(0, oldBytes.length), oldBytes);
  const again = new FileRepository<Project>(path, () => thirdTime);
  assert.deepEqual(again.history(draft.id), [first, second]);
  assert.deepEqual(again.all(), [second]);
});

test("file repository refuses an invalid complete line rather than silently losing history", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-malformed-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "project.synthetic.jsonl");
  const repo = new FileRepository<Project>(path, () => firstTime);
  repo.append(repositoryFixture.project(), 0);
  appendFileSync(path, "not-json\n");
  assert.throws(() => new FileRepository<Project>(path, () => secondTime));
});

test("file repository refuses a truncated final line rather than inferring a safe state", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-truncated-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "project.synthetic.jsonl");
  const repo = new FileRepository<Project>(path, () => firstTime);
  repo.append(repositoryFixture.project(), 0);
  appendFileSync(path, '{"version":');
  assert.throws(() => new FileRepository<Project>(path, () => secondTime));
});

test("file replay rejects non-contiguous revision history and mismatched deterministic ids", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-version-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "project.synthetic.jsonl");
  const draft = repositoryFixture.project();
  const repo = new FileRepository<Project>(path, () => firstTime);
  repo.append(draft, 0);
  repo.append(draft, 1);
  const [first, second] = readFileSync(path, "utf8").trimEnd().split("\n");
  writeFileSync(path, second + "\n" + first + "\n");
  assert.throws(() => new FileRepository<Project>(path, () => secondTime), /Invalid repository log/);
  writeFileSync(path, JSON.stringify({ ...JSON.parse(first), revisionId: "wrong" }) + "\n");
  assert.throws(() => new FileRepository<Project>(path, () => secondTime), /Invalid repository log/);
});

test("file append failure cannot advance in-memory history or allow further writes", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-unwritable-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "project.synthetic.jsonl");
  const repo = new FileRepository<Project>(path, () => firstTime);
  const draft = repositoryFixture.project();
  // A directory in place of the file exercises a deterministic local filesystem write error.
  mkdirSync(path);
  assert.throws(() => repo.append(draft, 0));
  assert.equal(repo.get(draft.id), undefined);
  rmSync(path, { recursive: true });
  assert.throws(() => repo.append(draft, 0), /failed previously/);
  assert.deepEqual(repo.all(), []);
});

interface SyntheticSnapshot {
  readonly id: string;
  readonly synthetic: true;
  readonly data: unknown;
}

function snapshot(data: unknown, id = "synthetic-record"): SyntheticSnapshot {
  return { id, synthetic: true, data };
}

test("interleaved histories preserve exact nested bigint and plain values across both stores and repeated replay", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-roundtrip-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "property.synthetic.jsonl");
  const ids = ["synthetic-A", "synthetic-B", "synthetic-雪"];
  const clock = () => firstTime;
  const memory = new InMemoryRepository<SyntheticSnapshot>(clock);
  // An existing empty file is also a valid initial journal.
  writeFileSync(path, "");
  let file = new FileRepository<SyntheticSnapshot>(path, clock);
  assert.deepEqual(file.all(), []);
  const expected = new Map<string, VersionedRecord<SyntheticSnapshot>[]>();
  const boundaryValues = [0n, 1n, -1n, (1n << 53n) - 1n, 1n << 53n, (1n << 53n) + 1n];

  // Deterministic bounded case generation, including magnitudes far beyond Number precision.
  let state = 123456789;
  for (let i = 0; i < 36; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const id = ids[i % ids.length];
    const generated = (BigInt(state) << BigInt(i + 20)) + BigInt(i);
    const units = boundaryValues[i] ?? (i % 2 === 0 ? generated : -generated);
    const value = snapshot({
      units,
      nested: [units.toString(), ["bigint", units.toString()], { exact: units }],
      misc: [null, true, false, 0, 0.25, Number.MAX_VALUE, Number.MIN_VALUE],
      text: "synthetic text\nwith Unicode 雪",
    }, id);
    const history = expected.get(id) ?? [];
    const version = history.length + 1;
    const revision = { id, version, revisionId: JSON.stringify([id, version]), recordedAt: firstTime, value };

    assert.deepEqual(memory.append(value, version - 1), revision);
    assert.deepEqual(file.append(value, version - 1), revision);
    history.push(revision);
    expected.set(id, history);
    const bytes = readFileSync(path);
    // Retrying the identical append at the old version must not add a second revision.
    for (const repo of [memory, file]) {
      assert.throws(() => repo.append(value, version - 1), {
        name: "VersionConflictError", id, expectedVersion: version - 1, actualVersion: version,
      });
    }
    assert.deepEqual(readFileSync(path), bytes);

    file = new FileRepository<SyntheticSnapshot>(path, clock);
    for (const repo of [memory, file]) {
      for (const [stableId, revisions] of expected) {
        assert.deepEqual(repo.get(stableId), revisions.at(-1));
        assert.deepEqual(repo.history(stableId), revisions);
      }
      assert.deepEqual(repo.all(), [...expected.values()].map(revisions => revisions.at(-1)));
    }
  }
  // An identical value at the current version, rather than a stale retry, is a new revision.
  const previous = expected.get(ids[0])?.at(-1);
  assert.ok(previous);
  const version = previous.version + 1;
  const repeated = { ...previous, version, revisionId: JSON.stringify([previous.id, version]) };
  assert.deepEqual(memory.append(previous.value, previous.version), repeated);
  assert.deepEqual(file.append(previous.value, previous.version), repeated);
  const replayed = new FileRepository<SyntheticSnapshot>(path, () => {
    throw new Error("replay must not read the clock");
  });
  assert.deepEqual(replayed.all(), memory.all());
  assert.deepEqual(replayed.history(previous.id), [...(expected.get(previous.id) ?? []), repeated]);
});

test("unsupported plain-data values and invalid versions leave existing snapshots unchanged in both stores", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-data-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "project.synthetic.jsonl");
  const repos = [new InMemoryRepository<SyntheticSnapshot>(() => firstTime),
    new FileRepository<SyntheticSnapshot>(path, () => firstTime)];
  const cyclic: unknown[] = [];
  cyclic.push(cyclic);
  const sparse = Array<string>(1);
  const extraArrayProperty = Object.assign(["value"], { label: "synthetic" });
  const unsupported = [undefined, NaN, Infinity, -Infinity, -0, new Date(firstTime),
    () => 0, Symbol("synthetic"), cyclic, sparse, extraArrayProperty];

  for (const repo of repos) {
    const first = repo.append(snapshot([0n, "first"]), 0);
    const originalBytes = existsSync(path) ? readFileSync(path) : undefined;
    for (const data of unsupported) {
      assert.throws(() => repo.append(snapshot(data), 1), /Repository|plain object/i);
      assert.deepEqual(repo.history(first.id), [first]);
    }
    for (const expectedVersion of [Number.MAX_SAFE_INTEGER + 1, "1", 1n]) {
      assert.throws(() => repo.append(snapshot("new"), expectedVersion as number), /Invalid expected version/);
    }
    assert.throws(() => repo.append(snapshot("new", "   "), 0), /nonempty/);
    assert.deepEqual(repo.all(), [first]);
    assert.deepEqual(existsSync(path) ? readFileSync(path) : undefined, originalBytes);
    const updated = repo.append(snapshot("new"), 1);
    assert.deepEqual(repo.history(first.id), [first, updated]);
  }
});

test("clock rejects impossible dates without consuming versions and permits supported UTC fractional precision", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-clock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "project.synthetic.jsonl");
  let now = "2024-02-29T12:34:56Z";
  const memory = new InMemoryRepository<SyntheticSnapshot>(() => now);
  const file = new FileRepository<SyntheticSnapshot>(path, () => now);
  for (const repo of [memory, file]) {
    now = "2024-02-29T12:34:56Z";
    const first = repo.append(snapshot("first"), 0);
    const bytes = existsSync(path) ? readFileSync(path) : undefined;
    for (const invalid of ["2023-02-29T12:34:56Z", "2024-04-31T00:00:00Z", "2024-02-29T24:00:00Z",
      "2024-02-29T12:34:56.1234Z", "2024-02-29T12:34:56+00:00", "2024-02-29T12:34:56"]) {
      now = invalid;
      assert.throws(() => repo.append(snapshot("second"), 1), /Clock/);
      assert.deepEqual(repo.history(first.id), [first]);
    }
    assert.deepEqual(existsSync(path) ? readFileSync(path) : undefined, bytes);
    for (const fractional of [".1Z", ".12Z", ".123Z"]) {
      now = "2024-02-29T12:34:56" + fractional;
      const revision = repo.append(snapshot(fractional), repo.history(first.id).length);
      assert.equal(revision.recordedAt, now);
    }
    assert.equal(repo.history(first.id).length, 4);
  }
  assert.deepEqual(new FileRepository<SyntheticSnapshot>(path, () => now).all(), file.all());
  assert.deepEqual(new FileRepository<SyntheticSnapshot>(path, () => now).history("synthetic-record"),
    memory.history("synthetic-record"));
});

test("file replay rejects malformed envelopes and value encodings after a valid revision", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-invalid-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "project.synthetic.jsonl");
  const repo = new FileRepository<SyntheticSnapshot>(path, () => firstTime);
  repo.append(snapshot(42n), 0);
  const prefix = readFileSync(path, "utf8");
  repo.append(snapshot(43n), 1);
  const second = JSON.parse(readFileSync(path, "utf8").slice(prefix.length));
  const { recordedAt: _missing, ...withoutTimestamp } = second;
  const malformed = [
    withoutTimestamp,
    { ...second, recordedAt: "2026-02-30T00:00:00Z" },
    { ...second, version: "2" },
    { ...second, id: "synthetic-unrelated" },
    { ...second, value: ["object", [["id", "synthetic-record"], ["data", ["bigint", 43]]]] },
    { ...second, value: ["object", [["id", "synthetic-record"], ["data", ["bigint", "4.3"]]]] },
    ...["43 ", "43\n", "43\r\n", "\t43", "+43", "043", "-0", "43.0"].map(digits => ({
      ...second, value: ["object", [["id", "synthetic-record"], ["data", ["bigint", digits]]]],
    })),
    { ...second, value: ["object", [["id", "synthetic-record"], ["data", ["array", null]]]] },
    { ...second, value: ["object", [["id", "synthetic-record"], ["data", true], ["data", false]]] },
  ];
  for (const [i, envelope] of malformed.entries()) {
    writeFileSync(path, prefix + JSON.stringify(envelope) + "\n");
    assert.throws(() => new FileRepository<SyntheticSnapshot>(path, () => secondTime),
      /Invalid repository log at line 2/, "malformed replay case " + i);
  }
});

test("file replay rejects invalid UTF-8, empty rows and a complete row without its newline", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-encoding-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "project.synthetic.jsonl");
  const repo = new FileRepository<SyntheticSnapshot>(path, () => firstTime);
  repo.append(snapshot("synthetic 雪"), 0);
  const bytes = readFileSync(path);
  writeFileSync(path, Buffer.concat([bytes, Buffer.from([0xff, 0x0a])]));
  assert.throws(() => new FileRepository<SyntheticSnapshot>(path, () => secondTime), /UTF-8/i);
  writeFileSync(path, Buffer.concat([bytes, Buffer.from("\n")]));
  assert.throws(() => new FileRepository<SyntheticSnapshot>(path, () => secondTime), /Invalid repository log at line 2/);
  writeFileSync(path, bytes.subarray(0, -1));
  assert.throws(() => new FileRepository<SyntheticSnapshot>(path, () => secondTime), /Incomplete repository log/);
});

function clockReentryContract(make: (clock: () => string) => Repository<SyntheticSnapshot>) {
  let onClock: (() => void) | undefined;
  const repo = make(() => {
    const callback = onClock;
    onClock = undefined;
    callback?.();
    return firstTime;
  });
  const first = repo.append(snapshot("first"), 0);
  let intervening: VersionedRecord<SyntheticSnapshot> | undefined;
  // A synchronous subscriber of the injected clock may append while a call is in progress.
  onClock = () => { intervening = repo.append(snapshot("intervening"), 1); };
  assert.throws(() => repo.append(snapshot("stale"), 1), {
    name: "VersionConflictError", id: first.id, expectedVersion: 1, actualVersion: 2,
  });
  assert.ok(intervening);
  assert.deepEqual(repo.history(first.id), [first, intervening]);
  assert.deepEqual(repo.all(), [intervening]);
  return repo;
}

test("in-memory repository rechecks the expected version after the injected clock returns", () => {
  clockReentryContract(clock => new InMemoryRepository<SyntheticSnapshot>(clock));
});

test("file repository rechecks the expected version before writing after the injected clock returns", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-clock-reentry-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "project.synthetic.jsonl");
  const repo = clockReentryContract(clock => new FileRepository<SyntheticSnapshot>(path, clock));
  const replayed = new FileRepository<SyntheticSnapshot>(path, () => firstTime);
  assert.deepEqual(replayed.history("synthetic-record"), repo.history("synthetic-record"));
});

test("file repository continues appending to its opening directory after a working directory change", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-path-"));
  const originalDirectory = process.cwd();
  t.after(() => {
    process.chdir(originalDirectory);
    rmSync(dir, { recursive: true, force: true });
  });
  const firstDirectory = join(dir, "first");
  const secondDirectory = join(dir, "second");
  mkdirSync(firstDirectory);
  mkdirSync(secondDirectory);
  const name = "project.synthetic.jsonl";
  process.chdir(firstDirectory);
  const repo = new FileRepository<SyntheticSnapshot>(name, () => firstTime);
  repo.append(snapshot("first"), 0);
  process.chdir(secondDirectory);
  repo.append(snapshot("second"), 1);
  assert.deepEqual(new FileRepository<SyntheticSnapshot>(join(firstDirectory, name), () => firstTime)
    .history("synthetic-record"), repo.history("synthetic-record"));
  assert.equal(existsSync(join(secondDirectory, name)), false);
});

test("revision envelope validates raw version precision while preserving generic numeric payloads", t => {
  const dir = mkdtempSync(join(tmpdir(), "bark-project-version-token-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "version.synthetic.jsonl");
  const repo = new FileRepository<SyntheticSnapshot>(path, () => firstTime);
  const written = repo.append(snapshot({ version: 0.25, text: "version: 1", data: [Number.MAX_VALUE] }), 0);
  const valid = readFileSync(path, "utf8");
  // Exact whole exponent spellings remain valid.
  writeFileSync(path, valid.replace('"version":1', '"version":1e0'));
  assert.deepEqual(new FileRepository<SyntheticSnapshot>(path, () => firstTime).all(), [written]);
  for (const version of ['"version":1.00000000000000001', '"version":1,"version":1']) {
    const malformed = valid.replace('"version":1', version);
    assert.notEqual(malformed, valid);
    writeFileSync(path, malformed);
    assert.throws(() => new FileRepository<SyntheticSnapshot>(path, () => firstTime), /Invalid repository log at line 1/);
    assert.equal(readFileSync(path, "utf8"), malformed);
  }
});
