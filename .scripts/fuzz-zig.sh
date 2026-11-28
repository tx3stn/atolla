#!/usr/bin/env bash
# Fuzzes everything the network reaches in the daemon, coverage-guided, for a fixed number of runs.
#
#   fuzz-zig.sh <runs>     e.g. 20K, 5M
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR/../atolla_headless/native/zig"

if [ "$#" -ne 1 ]; then
	echo "usage: $(basename "$0") <runs>" >&2
	exit 1
fi

crash="${ZIG_LOCAL_CACHE_DIR:-$(pwd)/.zig-cache}/f/crash"
rm -f "$crash"

zig build fuzz --fuzz="$1"

if [ -f "$crash" ]; then
	echo "" >&2
	echo "the fuzzer found a crash, its input is in $crash:" >&2
	xxd "$crash" | head -40 >&2
	exit 1
fi
