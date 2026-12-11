# @bark/community

## Purpose

Model project community posts, private-by-default social profiles, consent, moderation queues and creator-side metadata and announcement drafts in append-only repository contracts.

## Public API

The [package manifest](package.json) identifies the [public source entry](src/index.ts).
`InMemoryCommunityRepository`, `FileCommunityRepository`, `PostingService`, `SocialService`, `ModerationWorkspace`, `CreatorContent` and `AnnouncementScheduler` expose repositories and domain services.

The separate `@bark/community/test-kit` subpath exports development-only test
adapters; it is not the shared recon public index for frontier implementations.

## Stability

Reference services are local and scope-checked; social identity, profile discovery, reuse, moderation and retention policies remain unresolved (Q04/Q05). Creator launch requests are drafts, not on-chain instructions or permission to sign. Local moderation does not authorize promotion, disclosure or deletion of existing histories.

Code written and tests passing are distinct from independent review and
production readiness.

## Frontier markers

Package-specific registered frontier item IDs: F6, F8, F9, F14.
See the [Frontier TODO registry](../../docs/frontier-todos.md) for the exact source, test and fixture
sites and blocker questions, and the [frontier design index](../../docs/frontier/README.md) for acceptance limits.

## Tests

Synthetic repository, consent, visibility, moderation/audit, scheduling, input validation and creator draft tests.

From the repository root, with the locked development dependencies installed:

```sh
npm run build
node --test packages/community/dist/test/*.test.js
```

## Further reading

- [community](../../docs/community.md)
- [social](../../docs/social.md)
- [moderation workspace](../../docs/moderation-workspace.md)
- [creator project content](../../docs/creator-project-content.md)
- [privacy data map](../../docs/privacy-data-map.md)
