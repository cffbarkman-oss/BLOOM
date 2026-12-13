#!/bin/sh
first="$1"; shift
[ "$first" = exec ] || exit 64
exec /opt/codex/bin/codex --no-daemon exec --ignore-user-config --strict-config "$@"
