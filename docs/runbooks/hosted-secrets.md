# Hosted secrets

**Scope:** how secrets reach the hosted API, under [ADR 0016](../adr/0016-hosted-topology.md).
This is a proposal; the hosted entry point that will read these files does not exist yet.
Never print, log, commit or paste a secret, not even into a ticket, chat or pull request.

## Inventory

| File in `/etc/bark/credentials` | Content | Source | If the entry point does not receive it |
| --- | --- | --- | --- |
| `api-keys.json` | Key records with SHA-256 hashes, never plain keys | The key-issuing tool, not written yet | Start must fail with exit 2 |
| `rpc-url` | Provider endpoint, which may contain a key | The provider account, copied by its owner | Start must fail with exit 2 when a fetcher is configured |
| `log-wallet-salt` | Random text of at least 32 characters | Generated on the host | Wallets are redacted instead of hashed; start must warn |

The example unit names all three files, and systemd refuses to start the service (exit 243) when one is missing.
To run without the salt, remove its `LoadCredential` line.

These never belong on this host:

- wallet keys, seed phrases or the devnet test keypair;
- repository, CI or coding-agent credentials;
- the `dev-key` file from the local launcher.

A metrics key belongs only to the monitoring agent, because it has admin scope.

## Create the files

Run as root on the host.
Secrets come from standard input, so they do not reach the shell history or the process list.

```sh
install -d -o root -g root -m 0700 /etc/bark/credentials
umask 077
cat > /etc/bark/credentials/rpc-url.next     # paste, press Enter, then Ctrl-D
mv /etc/bark/credentials/rpc-url.next /etc/bark/credentials/rpc-url
openssl rand -hex 32 > /etc/bark/credentials/log-wallet-salt
```

Check the owner and mode without reading the content:

```sh
stat --format '%U:%G %a %n' /etc/bark/credentials /etc/bark/credentials/*
```

Expect `root:root`, mode 700 for the folder and mode 600 for each file.
The service user must not be able to read this folder.

## How the service gets them

```ini
# EXAMPLE, NOT APPLIED: part of bark-api@.service
LoadCredential=api-keys.json:/etc/bark/credentials/api-keys.json
LoadCredential=rpc-url:/etc/bark/credentials/rpc-url
LoadCredential=log-wallet-salt:/etc/bark/credentials/log-wallet-salt
EnvironmentFile=/etc/bark/api-%i.env
```

- `LoadCredential` gives the running service a private read-only copy and passes only a folder path to the program.
- `EnvironmentFile` is for settings that are not secret, because child processes inherit the environment.
- Do not use `Environment=` or command-line flags for a secret.

The entry point must:

- remove one trailing newline from each credential, and refuse a value that is empty;
- name the file, never its content, in an error;
- hand the endpoint to the fetcher and the salt to the loggers directly, because today they read `BARK_RPC_URL` and `BARK_LOG_WALLET_SALT` from the environment;
- replace provider errors with a fixed code before logging, because an error message can contain the endpoint.

## Check that logs are clean

This prints only a count, and reads the value from the file instead of the command line:

```sh
journalctl --namespace=bark --output=cat \
  | grep --count --fixed-strings --file=/etc/bark/credentials/rpc-url
```

Expect 0.
A blank line in the credential file would match every log line, so fix the file first if the count equals the number of lines.
Repeat the check for the salt.
This finds exact copies only, not encoded or shortened ones.

## Rotation

A running process keeps the values it started with, so every change needs a full restart.
In stage 2, restart the standby, cut over, then restart the other instance.

| Secret | When | Steps |
| --- | --- | --- |
| API key | A user leaves, a key expires, or a leak is suspected | Add the new hash and restart; hand over the new key and confirm it works; remove the old hash and restart again |
| Provider endpoint | On the provider's schedule, or after a suspected leak | Create the new endpoint, replace the file, restart, confirm the indexer is `ok`, then revoke the old one |
| Log wallet salt | Only after a suspected leak | Replace the file and restart; hashes from before and after no longer match |

**After a suspected leak, revoke first and accept the outage.**
Then replace the file, restart, and record what was exposed without repeating the value.
Deleting the text from a log, chat or commit does not make the secret safe again.

## Handling

- Hand a new API key to its user once, through a private channel, and keep no copy.
- Leave `/etc/bark/credentials` out of data backups, and keep a recovery copy in the owner's password manager.
- Write down who can become root on the host, because root can read every secret here.

See [environment and credentials](../env.md) and the [secret-scan runbook](secret-scan.md).
