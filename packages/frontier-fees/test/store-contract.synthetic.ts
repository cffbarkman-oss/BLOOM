import assert from "node:assert/strict";
import type { ConsentReservationStore, Grant } from "../src/store.js";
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
    if (shared) {
      const loser = commands.find(r => r !== winner)!;
      await assert.rejects(db.clients[0].commitReservation({ ...loser, resources: loser.resources.map(d => ({ ...d, version: 1n })) }), /funds/);
    }
    assert.equal(await db.committedCount(), 1);
  }
}
