# Dependency updates

Owner decision Q1 A (17 Dec 2026): Dependabot raises security updates for Bark's own dependency roots only.
It never touches retained third-party research copies or archives.
Configuration: [.github/dependabot.yml](../.github/dependabot.yml).

| Ecosystem | Directory | Watched manifests |
| --- | --- | --- |
| npm | `/` | `package.json` and `package-lock.json`, with workspaces `packages/*` and `apps/*` |
| npm | `/phase-a` | its `package.json` and `package-lock.json` |
| npm | `/engineering/ae-pilot` | its `package.json` and `package-lock.json` |
| pip | `/` | `requirements-bark-control-app.txt` (hash-pinned) |
| github-actions | `/` | the actions used in `.github/workflows/*.yml` |

- No version-update PRs: every entry sets `open-pull-requests-limit: 0`.
- One security PR per entry, labelled `dependencies`, subject `ci(dependabot): ...`.
- `docs/oracles/staged/package.json` is Bark's own and has no dependencies to watch.
- GitHub's dependency-graph table names `requirements.txt` for pip.
  Check that the graph lists the control-app file.

## Ignored, and why

- `docs/bark/` holds retained copies, listed in `docs/licences-retained.json`.
  They are six archives, three `package.json` files and one `pyproject.toml`.
  The four manifests sit under `docs/bark/engineering/2026-10-26-ae-pilot/`.
  Nobody installs or runs them; editing one changes a retained excerpt.
  BLOOM #365 did exactly that and was closed.
- Per GitHub's Dependabot options reference, `exclude-paths` and `open-pull-requests-limit` act on version updates only.
  A security update uses the entry whose directories hold its manifest.
  So three more entries list each copy's directory and ignore all versions (`">= 0"`).
  Dependabot then records the update as ignored and opens no PR.
  Source: dependabot-core commit 132eeb448acc, files `ignore_condition.rb` and `job.rb`.
  The `pyproject.toml` copy is a uv project, so both the `pip` and the `uv` entry ignore it.
- Phase-a's excerpts end in `.txt`: no parser reads them.
  The phase-a entry still excludes their trees.
- The configuration does not change alerts.
  Charlie dismisses an alert on a retained copy as "vulnerable code not used".

## A Dependabot PR on real code

It goes through queue review and full CI, like any PR.
Charlie merges it only under the merge pattern.
It cannot pass unchanged:

- Gate 11 (commit scope) reads `ci(dependabot)` as queue item `dependabot`; that item needs a row in the areas file.
- An npm or pip version change needs `docs/licences.md` regenerated.
  For the root npm workspace, `docs/dev-dependencies.md` and `docs/frontier/DEPENDENCIES.md` need it too.
- A pip change also needs its rows in `requirements-bark-control-app.licences.json`.
- Actions bumps in `ci.yml` or `ci-optional.yml` fail the documentation selftests.
  `scripts/ci-workflow-schema.mjs` pins their action refs, so that script changes too.

Never add `include: "scope"` to `commit-message`.
Gate 11 rejects the `ci(dependabot)(deps): ...` subjects it produces.
A new retained copy with a manifest needs its directory added to the matching ignore entry.
