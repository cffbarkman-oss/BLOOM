#!/usr/bin/env bash
set -eu
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
cc -std=c11 -O2 programs/bark-liquidity-controller/properties.synthetic.c -o "$out/properties"
BARK_FRONTIER_PROFILE=test node --input-type=module -e 'import "./packages/frontier-liquidity/dist/src/controller.synthetic.js"'
"$out/properties"
BARK_FRONTIER_PROFILE=test node packages/frontier-liquidity/test/controller.localnet.mjs "${1:-solana-test-validator}"
