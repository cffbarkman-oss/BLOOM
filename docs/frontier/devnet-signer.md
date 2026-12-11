# Devnet signer: the pinned wallet and where the Solana CLI is installed

`loadDevnetSigner` in `packages/frontier-gates/src/keys.ts` opens one wallet only: the capped devnet
wallet `FFJ3H7Dc1ardw88RuG9ErhQtBN5xvNmqJFuFYhjKRHpv` (owner decision 6 Dec 2026 #3, pinned under
8 Dec 2026 R8 and 10 Dec 2026 Money 6 A). A key file with any other address is refused. It is a
devnet address; nothing here is cleared for real funds.

The signer runs `solana-keygen` and `solana` from one fixed directory, `/opt/bark/solana/bin`, and
never looks them up on `PATH`. Before a binary is handed the open key file it must be a regular file
reached through no symlink, and it and every directory above it must be owned by root or by the user
running the signer and must not be group- or world-writable. The one exception is a sticky directory
(such as `/tmp`) above the binary's own directory: only an entry's owner can replace it there, and
that owner is checked too. The child process gets an empty environment, so the CLI finds its home
directory from the account's passwd entry; an account with no such entry cannot sign (CLI 4.1.2
stops when it finds no home directory). To install, copy the two binaries from the Solana CLI
release in use (4.1.2 is the version recorded in [DEPENDENCIES.md](DEPENDENCIES.md)), as root:

```sh
sudo install -d -m 0755 /opt/bark /opt/bark/solana /opt/bark/solana/bin
sudo install -m 0755 -o root -g root RELEASE/bin/solana RELEASE/bin/solana-keygen /opt/bark/solana/bin/
```

`RELEASE` is the release directory, for example the target of
`~/.local/share/solana/install/active_release`. A symlink into that directory is refused, so copy the
files again after a CLI upgrade. The signer also checks each signature the CLI prints against the
pinned address and Solana's off-chain message encoding (version 0) before returning it.

The address and the directory are constants in reviewed source. Changing either is a protected
change to `packages/frontier-gates/`. Tests use stand-in binaries through `loadPathSignerForTest`,
which works in the `test` profile only and takes the directory as an argument; no environment
variable can redirect the devnet signer.
