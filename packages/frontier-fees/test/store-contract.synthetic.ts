import assert from "node:assert/strict";
import type { ConsentReservationStore, Grant, Request } from "../src/store.js";
import type { Debit } from "../src/quote.js";
import { grant, request } from "./fixtures.synthetic.js";

// Supply an isolated database per invocation. Separate handles may share its durable state.
export async function runStoreContract(open: (grants: Grant[], balances: Debit[]) => Promise<{
  clients: ConsentReservationStore[]; committedCount(): Promise<number>
}>) {
  const a = grant("first", "op1", 60n), b = grant("second", "op2", 60n);
  const balances = a.review.gross.map(d => ({ ...d, units: 100n }));
  for (const shared of [false, true]) {
    const db = await open([a, b], balances);
    const commands = shared ? [request(a), request(b)] :
      Array.from({ length: 100 }, (_, i) => ({ ...request(a), idempotencyKey: "command-" + i }));
    const results = await Promise.allSettled(commands.map((r, i) => db.clients[i % db.clients.length].commitReservation(r)));
    const winners = results.flatMap((result, i) => result.status === "fulfilled" && result.value.kind === "committed" ? [commands[i]] : []);
    assert.equal(winners.length, 1);
    const winner = winners[0];
    assert.equal((await db.clients[0].replay(winner.idempotencyKey))?.ordinal, 1n);
    assert.equal((await db.clients[0].commitReservation(winner)).kind, "replayed");
    await assert.rejects(db.clients[0].commitReservation({ ...winner, digest: "different" }), /conflict/);
    // research-01 fees, idempotency-payload binding: every request field changed under the winner's
    // pending key is a conflict, never a replay of the winner and never a second reservation. The
    // cross-operation case is a complete, valid request for the other grant that reuses the key.
    const other = request(winner.grant === a.id ? b : a);
    const at = (k: number, patch: Partial<Request["resources"][number]>) =>
      winner.resources.map((row, i) => i === k ? { ...row, ...patch } : row);
    const changed: [string, Request][] = [
      ["grant", { ...winner, grant: other.grant }],
      ["operation", { ...winner, operation: other.operation }],
      ["account", { ...winner, account: winner.account + "-changed" }],
      ["role", { ...winner, role: winner.role + "-changed" }],
      ["digest", { ...winner, digest: other.digest }],
      ["operationVersion", { ...winner, operationVersion: winner.operationVersion + 1n }],
      ["resources (none)", { ...winner, resources: [] }],
      ["resources (first dropped)", { ...winner, resources: winner.resources.slice(1) }],
      ["resources (first repeated)", { ...winner, resources: [...winner.resources, winner.resources[0]] }],
      ...winner.resources.flatMap((row, k): [string, Request][] => [
        ["resources." + k + ".resource", { ...winner, resources: at(k, { resource: row.resource + "-changed" }) }],
        ["resources." + k + ".version", { ...winner, resources: at(k, { version: row.version + 1n }) }],
      ]),
      ["cross-operation", { ...other, idempotencyKey: winner.idempotencyKey }],
    ];
    // A field added to the request must be added here too.
    const covered = changed.map(([field]) => field.split(/[ .]/u)[0]).filter((field, i, all) => all.indexOf(field) === i && field in winner);
    assert.deepEqual(covered.sort(), Object.keys(winner).filter(field => field !== "idempotencyKey").sort());
    for (const [i, [field, reused]] of changed.entries()) {
      await assert.rejects(db.clients[i % db.clients.length].commitReservation(reused), /conflict/, field);
    }
    for (const client of db.clients) {
      assert.equal((await client.replay(winner.idempotencyKey))?.ordinal, 1n);
      assert.equal((await client.commitReservation(winner)).kind, "replayed");
    }
    if (shared) {
      const loser = commands.find(r => r !== winner)!;
      await assert.rejects(db.clients[0].commitReservation({ ...loser, resources: loser.resources.map(d => ({ ...d, version: 1n })) }), /funds/);
    }
    assert.equal(await db.committedCount(), 1);
  }
}
