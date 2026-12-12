# N39 saved-association correction

The original 3521ad8 candidate could continue saying the chart matched a named snapshot after another sequential writer replaced that entry and the user refreshed the list. The chart itself was correctly left unchanged. This correction clears the association when its entry disappears, changes version/name or has different normalized presentation content. Failed library reads also clear the unverifiable association. Own acknowledged rename advances the associated version, so an unchanged subsequent refresh retains it.

No chart, storage model, payload limit or automatic loading behavior changed. The user must explicitly load the new entry to associate it again. Current chart data and stored bytes remain unchanged by refresh.

The exact reviewer script, SHA-256 85dfc9a7da3fed7e99f8e401456d9ecc7273effc719fceae50a65da99e082c83, was copied from the reviewer worktree and run unchanged. The reviewer reported commit 5660e4481e90dfd1195595dc586f7090c819a3bd; that Git object was not yet present in this implementation checkout. Source bytes were verified directly against the supplied hash, without claiming Git-object verification.

Three focused browser groups cover real libraryStore replacement, rename, delete, own rename, corrupt read and explicit re-load behavior. Fifty-six Node tests pass. The six original browser groups rerun from a byte-identical temporary sibling script, with new results/captures retained here. Original source receipts and evidence remain unchanged. Independent closure is pending.
