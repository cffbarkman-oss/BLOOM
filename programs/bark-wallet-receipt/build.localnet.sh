#!/usr/bin/env bash
set -euo pipefail
src=$(cd "$(dirname "$0")" && pwd)
bin=${SBF_LLVM_BIN:-"$HOME/.cache/solana/v1.57/platform-tools/llvm/bin"}
(cd "$bin" && sha256sum --status -c - <<'PINS'
6672ea42140527104c230c995992edf7147308a370ae3e52163821896d9b8c1a  clang
e54c88f3021702b13527e4b255e0e299420ebe11d17ece99a338a5d789ef18ed  ld.lld
PINS
)
env -i LC_ALL=C "$bin/clang" --no-default-config -target sbf -mcpu=generic -O2 -Werror \
  -c "$src/receipt.localnet.c" -o "$1/receipt.o"
env -i LC_ALL=C "$bin/ld.lld" -T "$src/../bark-liquidity-controller/localnet.ld" -z notext -shared \
  --entry entrypoint "$1/receipt.o" -o "$1/receipt.localnet.so"
(cd "$1" && sha256sum --status -c "$src/elf.localnet.sha256")
