#!/usr/bin/env bash
set -eu
bin=${SBF_LLVM_BIN:-"$HOME/.cache/solana/v1.57/platform-tools/llvm/bin"}
src=$(dirname "$0")
out=${1:?supply a temporary output directory}
mkdir -p "$out"
"$bin/clang" -target sbf -mcpu=generic -O2 -fno-builtin -fno-stack-protector -Werror -c "$src/controller.localnet.c" -o "$out/controller.o"
"$bin/ld.lld" -T "$src/localnet.ld" -z notext -shared --entry entrypoint "$out/controller.o" -o "$out/controller.localnet.so"
