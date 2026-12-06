# R3-RECON-006 · Recorded fixture provenance is missing from detached filenames

Offline review specification. Profile `test`, evidence marker `{"synthetic": true}`.

Inspect corpusRecordFilename and the strict on-disk filename check together. Both specify an unmarked basename. The closed record and manifest schemas independently require recorded=true.

The wrapper, nested fixture and manifest declare recorded provenance, and corpus directories identify the lane. The published record basename is a digest plus .json. The reader enforces that form. Direct capture also accepts plain JSON basenames. The legacy fixture path validator expects an unmarked name too. The schemas carry a declared cluster on the nested fixture and manifest, with no explicit capture profile. Moving a file loses the filename label required by round 3.

**Acceptance criterion.** Make writers and readers agree on the .recorded. marker, document legacy intake and verify detached filenames, payload markers, capture profile and digest binding together.
