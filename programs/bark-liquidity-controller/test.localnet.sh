#!/usr/bin/env bash
set -eu
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
cc -std=c11 -O2 programs/bark-liquidity-controller/properties.synthetic.c -o "$out/properties"
BARK_FRONTIER_PROFILE=test node --input-type=module -e 'import "./packages/frontier-liquidity/dist/src/controller.synthetic.js"'
"$out/properties"
if [ "$#" -gt 0 ]; then export BARK_VALIDATOR_BIN="$1"; fi
BARK_LOCALNET=1 BARK_FRONTIER_PROFILE="${BARK_FRONTIER_PROFILE:-test}" node packages/frontier-liquidity/test/controller.localnet.mjs
for boundary in zero one max overflow; do
  BARK_LOCALNET=1 BARK_FRONTIER_PROFILE="${BARK_FRONTIER_PROFILE:-test}" node packages/frontier-liquidity/test/controller.localnet.mjs "$boundary"
done
