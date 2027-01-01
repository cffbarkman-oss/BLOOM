# p0-m2-c6-fresh-wallet-binding: the budget records of one disposable devnet wallet

`openDevnetWallet` in `keys.ts` now writes files. They are the budget of the one disposable test wallet that an
approved rehearsal plan names. They lie outside the repository, in `.bark-devnet-wallets` in the home directory of
the account running the rehearsal. The directory has mode 700 and each file has mode 600. A file is created once
and never rewritten.

A record holds the wallet's public address, the plan digest, lamport amounts, a message digest, a public transaction
signature or an outcome. No record holds a user, a key, a key path or an endpoint. The module also keeps a private
WeakSet, which only tells its own wallet objects from copies. It ends with the process.

The source stays `nonstore` for the reason that the map already gives for the rehearsal script. These are operator-held
files about Bark's own test wallet, not a product store with a retention key. The operator keeps them as long as the
wallet can sign, because without them it is refused. Their retention after that is not covered by this map.

The rehearsal script reads the finalized history of that wallet, and its D0 record now also shows the budget totals. It
keeps no new kind of user data. The list of signatures is dropped when the read ends.

| Store group(s) | Reviewed source | Storage-surface fingerprint |
| --- | --- | --- |
| `nonstore` | `packages/frontier-gates/src/keys.ts` | `d514a5d42ae9586e-6a8976916c03ec73-5713b176c84888d9-ca5a91dceae23931` |
| `nonstore` | `scripts/frontier/devnet-e2e-rehearsal.mjs` | `9aade4a1fa0844c1-88f14dea978798ea-8c7ca5c1d52379ad-49d870b334bd182d` |
