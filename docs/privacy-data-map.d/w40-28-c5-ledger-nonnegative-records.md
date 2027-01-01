# w40-28-c5-ledger-nonnegative-records: refuse negative quantities and check claim reads

No new state is kept, and both groups still fit.

`packages/ledger/src/store.ts` gains `checkClaimConsistency`. It compares the scoped claim read of a
store with the log of the same store. Three maps and two sets live inside one call. They hold record
ids, idempotency keys and positions in the log, and they end with the call. The function writes nothing
and logs nothing. Its answer names a faulty record by kind and id only, since a faulty read can hand
over the record of another person. The stores keep the same fields and the same retention key.

`packages/ledger/test-kit/repository.ts` is a development contract for store adapters. Its wide journal
amount is now positive. An adapter must also refuse each negative quantity. All records are synthetic.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `ledger` | `packages/ledger/src/store.ts` | `da94f930b743386a-f5f96550b1950b2f-9d8339bb3c788299-dfe08c8a9a50c70e` |
| `nonstore` | `packages/ledger/test-kit/repository.ts` | `a16e11177b94991a-e03817151b524011-cf949277ba2cb65e-87d523977762be76` |
