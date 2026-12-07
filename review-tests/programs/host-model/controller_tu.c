// Review-only translation unit (CLAUDE-programs review). Compiles the unmodified
// paired-fixture controller source and exports its static instruction processor.
// Build with -DBARK_SETTLEMENT_FIXTURE -Dentrypoint=controller_entrypoint.
#include "controller.localnet.c"
u64 controller_call(Account *a, u64 n, u8 *d, u64 len, const Key *id) { return process(a, n, d, len, id); }
