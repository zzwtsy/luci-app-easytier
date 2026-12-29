#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$PWD/node_modules/.bin:$PATH"
groups=(luci runtime contracts packages tooling)
shopt -s nullglob globstar dotglob

# Fail before running any suite if a test would be silently left out.
check_test_locations() {
	local file group
	for file in tests/*.{mjs,sh} tests/**/{*.test.mjs,*.test.sh,test_*.py}; do
		for group in "${groups[@]}"; do
			[[ "$file" == tests/"$group"/* ]] && continue 2
		done
		echo "Move $file to a test group (${groups[*]})." >&2
		exit 1
	done
}

require_tools() {
	local tool
	for tool in "$@"; do
		command -v "$tool" >/dev/null || { echo "Required development tool is missing: $tool" >&2; exit 1; }
	done
}

check_node() {
	require_tools node
	[[ "$(node -p 'process.versions.node.split(".")[0]')" == 24 ]] || {
		echo "Node.js 24 is required; found $(node --version)" >&2
		exit 1
	}
}

lint() {
	require_tools rg python3 eslint shellcheck msgfmt xgettext
	check_node
	echo '==> Static checks'
	bash scripts/checks/static.sh
}

test_group() {
	local group=$1 file start=$SECONDS
	local -a files python=()
	files=(tests/"$group"/**/{*.test.mjs,*.test.sh,test_*.py})
	(( ${#files[@]} )) || { echo "No tests found for $group" >&2; exit 1; }
	echo "==> $group (${#files[@]} files)"
	for file in "${files[@]}"; do
		case "$file" in
			*.mjs) echo "$file"; node "$file" ;;
			*.sh) echo "$file"; bash "$file" ;;
			*.py) python+=("$file") ;;
		esac
	done
	if (( ${#python[@]} )); then python3 -m unittest "${python[@]}"; fi
	echo "Passed $group in $((SECONDS - start))s."
}

case "${1:-check}" in
	lint) lint; exit ;;
	check) lint ;;
	test) ;;
	*)
		for group in "${groups[@]}"; do
			if [[ "$1" == "$group" ]]; then test_group "$group"; exit; fi
		done
		echo "Unknown check: $1" >&2
		exit 2
		;;
esac

check_node
require_tools python3 make unzip tar gzip xgettext
check_test_locations
for group in "${groups[@]}"; do test_group "$group"; done
if [[ "${1:-check}" == test ]]; then
	echo 'All host tests passed.'
else
	echo 'All local development checks passed.'
fi
