# Source adoption and evidence index

The two-source permission refinement is **reviewed and prepared, not installed**. Current installed `profiles.py`/`entry.py` still match their old pins. Adoption replaces those two files and repins only their entries in `installation.json`; the seven other auth modules, eighteen external pins and seven role profiles remain unchanged. The consumed17-file installer is not reused.

[Source adoption plan](SOURCE-ADOPTION-PLAN.json) records exact before/after hashes and the sequence: new PR → actual CI → same-head human review → admitted merge and postmerge verification → fresh maintenance hold → qualified three-file upgrade and complete readback. Its future gate fields remain null. Key entry and model dispatch remain closed.

[The public canary](public-canary/RESULT.json), independently checked in [its actual review](public-canary/independent-actual-review/REPORT.json), passed six allowed file operations and eight refusal checks in one fixed fake-worktree execution. This establishes that finite rule/operation combination. It is not actual Task003 qualification and does not prove every filesystem or rename path.

The local CI evidence contains **386 nested method executions**, including repeated methods:205 existing +134 file-scope +47 R4. It is not386 distinct tests. The [CI review](ci-preparation/independent-review/REPORT.json) covered six source-view cases. The seventh existing outer case is the unchanged offline benchmark preparation test using temporary git/Python fixtures; it is not an entirely mocked source-view test. Required hosted CI for the new candidate remains pending.

Additional evidence: [scope review](scope-independent-review/REPORT.json) and [compatibility results](compatibility/REPORT.json). Historical source/evidence remains preserved; this index confers no task reservation, source adoption, merge permission or V2 activation.
