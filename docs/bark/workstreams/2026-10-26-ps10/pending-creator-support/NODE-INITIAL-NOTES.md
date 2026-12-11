# Initial unit-check rework

Initial six-group run: four passed and two failed. The negative tests incorrectly expected capture to reject a different otherwise valid NEW request ID, and expected mutating only a witness (not passed to capture) to make capture fail. Existing-witness matching correctly rejects a changed ID; initial capture must permit a new exact eligible request. Assertions were corrected without changing runtime behavior. Initial test source is retained as NODE-INITIAL.mjs.txt. The console failure was observed but no full raw stdout file was saved; it is not relabelled a pass.
