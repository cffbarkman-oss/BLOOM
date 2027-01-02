# p0-m2-c6-fresh-wallet-binding: the budget records of one disposable devnet wallet

`openDevnetWallet` in `keys.ts` now writes files. They are the budget of the one disposable test wallet that an
approved rehearsal plan names. They lie outside the repository, in `.bark-devnet-wallets` in the home directory of
the account running the rehearsal. The directory has mode 700 and each file has mode 600. A file is created once
and never rewritten. Beside it, `.bark-devnet-wallets-latest` holds one file for each wallet, with the same modes. It states
the public address, the number of records and the digest of the last one. Each step replaces it.

A record holds the wallet's public address, the plan digest, lamport amounts, a block height, a message digest, a public
transaction signature or an outcome. A settled record also holds its proof: the signature, slot and status of each
finalized transaction that names this test wallet. The wallet's own balances around it are kept as well. A stranger can send such a
transaction. Nothing about them is kept except its public signature. No record holds a user, a key, a key path or an endpoint. The module also keeps a private
WeakSet, which only tells its own wallet objects from copies. It ends with the process.

The source stays `nonstore` for the reason that the map already gives for the rehearsal script. These are operator-held
files about Bark's own test wallet, not a product store with a retention key. The operator keeps them as long as the
wallet can sign, because without them it is refused. Their retention after that is not covered by this map.

The rehearsal script reads the finalized history of that wallet, and its D0 record now also shows the budget totals. It
keeps no new kind of user data. The script itself drops the list of signatures after the read.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/frontier-gates/src/keys.ts` | `770025f897d4fe6b-f200154df36be7dd-b0f04c7523c52583-1ba3eff6d6ad4bbc` |
| `nonstore` | `scripts/frontier/devnet-e2e-rehearsal.mjs` | `9aade4a1fa0844c1-88f14dea978798ea-8c7ca5c1d52379ad-49d870b334bd182d` |
