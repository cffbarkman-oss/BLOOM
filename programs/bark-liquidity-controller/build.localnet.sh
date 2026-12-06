#!/usr/bin/env bash
set -euo pipefail

src=$(cd "$(dirname "$0")" && pwd)
version=v1.57
bin=${SBF_LLVM_BIN:-"$HOME/.cache/solana/$version/platform-tools/llvm/bin"}
# Pin the Linux x86_64 tools even when their installation directory is overridden.
(cd "$bin" && sha256sum --status -c - <<'PINS'
6672ea42140527104c230c995992edf7147308a370ae3e52163821896d9b8c1a  clang
e54c88f3021702b13527e4b255e0e299420ebe11d17ece99a338a5d789ef18ed  ld.lld
PINS
) || { echo "Missing or mismatched $version SBF compiler/linker" >&2; exit 1; }

build() {
  local out=$1
  mkdir -p "$out"
  env -i LC_ALL=C SOURCE_DATE_EPOCH=0 "$bin/clang" --no-default-config -target sbf -mcpu=generic -O2 \
    -fno-builtin -fno-stack-protector -Werror -c "$src/controller.localnet.c" -o "$out/controller.o"
  env -i LC_ALL=C SOURCE_DATE_EPOCH=0 "$bin/ld.lld" -T "$src/localnet.ld" -z notext -shared \
    --entry entrypoint "$out/controller.o" -o "$out/controller.localnet.so"
  (cd "$out" && sha256sum -c "$src/elf.localnet.sha256")
}

if [[ $# != 1 ]]; then echo "Supply an output directory or --check" >&2; exit 2; fi
if [[ $1 == --check ]]; then
  scratch=$(mktemp -d)
  trap 'rm -rf "$scratch"' EXIT
  build "$scratch/first"
  build "$scratch/second"
  cmp "$scratch/first/controller.localnet.so" "$scratch/second/controller.localnet.so"
  sha256sum "$scratch/first/controller.localnet.so"
else
  build "$1"
fi
