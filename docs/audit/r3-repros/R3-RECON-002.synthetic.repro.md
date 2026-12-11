# R3-RECON-002 · The boundary scan does not follow every local re-export reachable from recon

Offline review specification. Profile `test`, evidence marker `{"synthetic": true}`.

Compare the existing passing helper-re-export rejection to the source iteration and owner predicate. This is a static coverage finding. No transitive module was executed.

Direct exports in a recon workspace are scanned. The checker has no ownership classification for repository modules outside packages and apps. It skips those source files, and resolving the immediate target in TypeScript does not inspect its exports. An indirect dependency through such a module has no end-to-end classification.

**Acceptance criterion.** Require a known allowed owner for every reachable local module or traverse its exports. A recon entry with a transitive frontier dependency must produce a diagnostic naming the dependency. Keep the public interface package as a positive control.
