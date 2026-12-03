import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileRepository, InMemoryRepository, VersionConflictError } from "../src/repository.js";
import type { Repository } from "../src/repository.js";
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
