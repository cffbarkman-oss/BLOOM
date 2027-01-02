# p0-m2-c6-fresh-wallet-binding: the budget records of one disposable devnet wallet

`openDevnetWallet` in `keys.ts` now writes files. They are the budget of the one disposable test wallet that an
approved rehearsal plan names. They lie outside the repository, in `.bark-devnet-wallets` in the home directory of
the account running the rehearsal. The directory has mode 700 and each file has mode 600. A file is created once
and never rewritten. Outside the home directory, `/var/lib/bark-devnet-wallets` holds one file for each wallet, with the same modes. It states
the public address, the number of records and the digest of the last one. Each step replaces it. An `observed` record keeps a snapshot
that shows a new transaction. It holds the same kind of data as the other snapshots.

A record holds the wallet's public address, the plan digest, lamport amounts, a block height, a message digest, a public
transaction signature or an outcome. Every record except a signature also holds the finalized snapshot it was made from: the
signature, slot and error of each finalized transaction that names this test wallet. The wallet's own balances around it are kept as well. A stranger can send such a
transaction. Only its public signature, slot and error are kept, and nothing else about them. No record holds a user, a key, a key path or an endpoint. The module also keeps a private
WeakSet, which only tells its own wallet objects from copies. It ends with the process.

The source stays `nonstore` for the reason that the map already gives for the rehearsal script. These are operator-held
files about Bark's own test wallet, not a product store with a retention key. The operator keeps them as long as the
wallet can sign, because without them it is refused. Their retention after that is not covered by this map.

`keys.ts` reads the finalized history of that wallet from the fixed public devnet endpoint. It sends the wallet's address, its
transaction signatures, a blockhash and, for a fee quote, the unsigned message of this test wallet. None of them is secret. It keeps nothing in memory after the wallet is dropped.
The rehearsal script no longer reads that history. Its records of D0 and of the planned steps show the budget totals. They
hold no new kind of user data.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/frontier-gates/src/keys.ts` | `e0ad939d19080d4f-3779022df8e52c49-8b6872add24123f8-e85e40b9b8059c6f` |
