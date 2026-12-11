#!/usr/bin/env bash
set -euo pipefail
src=$(cd "$(dirname "$0")" && pwd)
controller="$src/../bark-liquidity-controller"
bin=${SBF_LLVM_BIN:-"$HOME/.cache/solana/v1.57/platform-tools/llvm/bin"}
(cd "$bin" && sha256sum --status -c - <<'PINS'
6672ea42140527104c230c995992edf7147308a370ae3e52163821896d9b8c1a  clang
e54c88f3021702b13527e4b255e0e299420ebe11d17ece99a338a5d789ef18ed  ld.lld
PINS
)
build() {
  env -i LC_ALL=C SOURCE_DATE_EPOCH=0 "$bin/clang" --no-default-config -target sbf -mcpu=generic -O2 \
    -fno-builtin -fno-stack-protector -Werror -DBARK_SETTLEMENT_FIXTURE -c "$2" -o "$out/$1.o"
  env -i LC_ALL=C SOURCE_DATE_EPOCH=0 "$bin/ld.lld" -T "$controller/localnet.ld" -z notext -shared \
    --entry entrypoint "$out/$1.o" -o "$out/$1.localnet.so"
}
out=$1
build settlement "$src/settlement.localnet.c"
build controller "$controller/controller.localnet.c"
(cd "$out" && sha256sum -c "$src/elf.localnet.sha256")
