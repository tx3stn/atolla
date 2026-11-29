#!/usr/bin/env bash
# Fails if a linux binary needs a newer glibc than Debian bookworm's, the oldest distro atolla
# supports.
#
#   check-glibc-floor.sh build/atolla
set -euo pipefail

FLOOR="2.36"

if [ "$#" -ne 1 ]; then
	echo "usage: $(basename "$0") <binary>" >&2
	exit 1
fi

binary="$1"
newest="$(readelf -V "$binary" | grep -o 'GLIBC_[0-9][0-9.]*' | sed 's/^GLIBC_//' | sort -uV | tail -n 1)"

if [ -z "$newest" ]; then
	echo "$binary has no glibc symbol versions" >&2
	exit 1
fi

if [ "$(printf '%s\n%s\n' "$newest" "$FLOOR" | sort -V | tail -n 1)" != "$FLOOR" ]; then
	echo "$binary needs glibc $newest, newer than the $FLOOR floor" >&2
	exit 1
fi

echo "$binary needs glibc $newest, within the $FLOOR floor"
