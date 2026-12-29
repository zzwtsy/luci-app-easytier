#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/include"
: >"$TMP/rules.mk"
: >"$TMP/include/package.mk"

check_conflicts() {
	local variant="$1" dump="$2" apk="$3" expected="$4" actual
	actual="$(make -s -f "$ROOT/$variant/Makefile" -f "$ROOT/tests/packages/make/package-conflicts.mk" \
		TOPDIR="$TMP" INCLUDE_DIR="$TMP/include" BUILD_DIR="$TMP" APP_ARCH=x86_64 \
		DUMP="$dump" CONFIG_USE_APK="$apk" check)"
	[[ "$actual" == "$expected" ]] || {
		echo "$variant (DUMP=$dump CONFIG_USE_APK=$apk) expected $expected, got $actual" >&2
		exit 1
	}
}

# Only one edge may reach Kconfig. Both variants must conflict at install time.
for apk in '' y; do
	check_conflicts easytier 1 "$apk" '|'
	check_conflicts easytier-noweb 1 "$apk" 'easytier|'
done
check_conflicts easytier '' '' 'easytier-noweb|'
check_conflicts easytier-noweb '' '' 'easytier|'
check_conflicts easytier '' y 'easytier-noweb|!easytier-noweb'
check_conflicts easytier-noweb '' y 'easytier|!easytier'

echo "Package conflict checks passed."
