Initial own browser helper reused top-level const e in Runtime.evaluate; it failed before the second input. Preserved initial helper/output. Corrected only that helper lexical scope with an IIFE; candidate source stayed unchanged.

An optional attempt to compare the Mac-local6927 baseline object failed because that object is absent here; its piped empty SHA was not used. The exact seven-digit patch was then reproduced from canonical c7 base content and matched c26a0cf... byte-for-byte. This proves two-file source identity, not Mac repository ancestry or a claim that local15/9 tests passed.
