import assert from "node:assert/strict";
import { test } from "node:test";
import { matchRoute, type LaunchpadMode, type PaperViewDisclosure, type PaperViewSnapshotSource } from "@bark/api";
import { R2ReadError } from "../src/routes/r2/errors.js";
import { readPaper, type R2PaperPorts } from "../src/routes/r2/paper.js";

const prefix = "/v1/views/r2/paper/";
const principalId = "synthetic-reader";
const binding = { accountId: "paper:account:synthetic-reader", creatorId: "synthetic-private-binding" };
const disclosure: PaperViewDisclosure = { simulated: true, verification: "not-verified", model: "reference-naive",
  latencyModel: { kind: "seeded-fixed", delayMs: 101 }, impactModel: "quote-only-no-additional-impact",
  seed: 1, statement: "Simulated results only; not live or verified performance." };
const record = { mode: "paper", disclosure } as const;
const quoteAsset = "paper-usd-cent" as const;
const account = { ...record, id: binding.accountId, creatorId: binding.creatorId, openedAtMs: 10, resetFrom: null, quoteAsset };
const receiptId = "paper:receipt:synthetic-order";
const order = { ...record, id: "paper:order:synthetic", accountId: binding.accountId, baseAssetId: "synthetic-asset",
  side: "buy" as const, baseUnits: 3n, quoteRequestId: "synthetic-request", createdAtMs: 11 };
const snapshot: PaperViewSnapshotSource = { ...record, account, status: "active", balance: { ...record, accountId: binding.accountId,
  quoteAsset, quoteUnits: 100n, baseBalances: [] }, orders: [order], fills: [], receipts: [
    { ...record, id: "paper:receipt:synthetic-founding", accountId: binding.accountId,
      atMs: 10, kind: "founding-allocation", account, quoteUnits: 100n },
    { ...record, id: receiptId, accountId: binding.accountId, atMs: 11, kind: "order-recorded", order }] };

function read(ports: R2PaperPorts | undefined, path = "account", query = "?mode=paper", mode: LaunchpadMode = "paper") {
  const url = new URL("http://fixture.invalid" + prefix + path + query);
  const match = matchRoute("GET", url.pathname);
  assert.ok(match);
  return readPaper(ports, url, match, 1, mode, principalId);
}
test("configured paper account and receipt reads use exact binding", async () => {
  const calls: string[] = [];
  const ports: R2PaperPorts = {
    bind(principal) { calls.push(principal); return binding; },
    snapshot(id) { calls.push(id); return snapshot; },
  };
  const accountView = await read(ports);
  assert.equal(accountView.screen, "R2-08");
  assert.equal(accountView.mode, "paper");
  assert.equal(accountView.data?.accountStatus, "active");
  assert.equal(accountView.data?.balance.status, "observed");
  const tradeView = await read(ports, "trade", "?mode=paper&receiptId=" + receiptId);
  assert.equal(tradeView.screen, "R2-09");
  assert.equal(tradeView.mode, "paper");
  if (tradeView.screen !== "R2-09") assert.fail();
  assert.equal(tradeView.data?.receipt.status, "observed");
  assert.equal(tradeView.data?.recordState, "recorded");
  assert.deepEqual(calls, [principalId, binding.accountId, principalId, binding.accountId]);
  assert.ok(!JSON.stringify(tradeView).includes(binding.creatorId));
});
test("paper wrong modes and private query keys fail before binding", async () => {
  const ports: R2PaperPorts = { bind: () => assert.fail("binding called"), snapshot: () => assert.fail("snapshot called") };
  await assert.rejects(read(ports, "account", "?mode=live", "live"), (cause: unknown) => cause instanceof R2ReadError && cause.code === "mode-mismatch");
  await assert.rejects(read(ports, "account", "?mode=paper&accountId=paper:account:other"));
  await assert.rejects(read(ports, "trade", "?mode=paper&receiptId=unscoped"));
  await assert.rejects(read(ports, "trade", "?mode=paper&receiptId=" + receiptId + "&receiptId=" + receiptId));
  await assert.rejects(read(undefined), (cause: unknown) => cause instanceof R2ReadError && cause.code === "not_implemented");
});
test("paper access denial and known not-created state are distinct", async () => {
  const denied: R2PaperPorts = { bind: () => null, snapshot: () => assert.fail("snapshot called") };
  await assert.rejects(read(denied), (cause: unknown) => cause instanceof R2ReadError && cause.code === "unauthorized");
  const notCreated: R2PaperPorts = { ...denied, bind: () => ({ status: "not-created" }) };
  const empty = await read(notCreated);
  assert.equal(empty.state, "empty");
  assert.equal(empty.data?.accountStatus, "not-created");
  assert.equal(empty.data?.balance.status, "unknown");
  const ports: R2PaperPorts = { bind: () => binding, snapshot: () => snapshot };
  await assert.rejects(read(ports, "trade", "?mode=paper&receiptId=paper:receipt:foreign"), (cause: unknown) => cause instanceof R2ReadError && cause.code === "not_found");
});
test("a mismatched source is denied without reporting", async () => {
  const ports: R2PaperPorts = { bind: () => binding,
    snapshot: () => ({ ...snapshot, account: { ...account, creatorId: "synthetic-other" } }),
    report: () => assert.fail("report called") };
  await assert.rejects(read(ports), (cause: unknown) => cause instanceof R2ReadError && cause.code === "not_found");
});
test("report failure does not erase the observed paper ledger", async () => {
  const ports: R2PaperPorts = { bind: () => binding, snapshot: () => snapshot, report: () => { throw new Error("private source error"); } };
  const view = await read(ports);
  if (view.screen !== "R2-08") assert.fail();
  assert.equal(view.data?.balance.status, "observed");
  assert.equal(view.data?.performance.status, "unavailable");
  assert.ok(!JSON.stringify(view).includes("private source error"));
});
