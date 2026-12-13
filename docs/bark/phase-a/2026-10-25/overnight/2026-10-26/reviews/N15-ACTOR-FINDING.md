# N15 P2: failed actor read relabels private prior context

Candidate `83e8743d08a8311fbe3714677fe89096279da1a5`, app actor-change/request/run catch paths. Actor selection is explicitly fictional and is not production authentication. This finding concerns actual context fidelity and private projection in the bounded study.

Load source actor with a delivered private recovery record. Stub the next `/api/view` as HTTP 503, then select visitor. Actor variable and URL hash change before the read succeeds. `view` remains the old source projection; failure catch calls `render()`, which labels it with the new actor. Actual result: selected `mock-visitor`, hash `#actor=mock-visitor`, projected actor `mock-source`, private recovery visible and source controls visible. The real server visitor projection has zero records.

Run `node n15-actor-repro.mjs /tmp/bark-n15-review` from this directory (or supply another exact disposable candidate). Exit 1 reproduces the defect. Script SHA256 `251905ba70c9613b857688210e41460002485188d2829ebdd54284e5094b14e0`. Exact old output is `N15-ACTOR-OLD.json`.

Required narrow correction: on actor-read failure, fail closed by clearing stale projection/actions or restore the previous matching actor/context, with response actor/schema binding before display. Check HTTP error, fetch rejection and mismatched successful response. No acceptance is recorded while open. Root was notified; independent delivery/privacy/restart checks continue.
