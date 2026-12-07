// Review-only translation unit (CLAUDE-programs review). Compiles the unmodified
// settlement source and exports its static instruction processor.
// Build with -Dentrypoint=settlement_entrypoint.
#include "settlement.localnet.c"
u64 settlement_call(Account *a, u64 n, u8 *d, u64 len, const Key *id) { return process(a, n, d, len, id); }
