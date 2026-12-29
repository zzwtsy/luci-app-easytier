#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
if [[ $# != 2 || -z "$1" || -z "$2" ]]; then
	echo 'Usage: assemble-feed-site.sh <artifact-root> <site-root>' >&2
	exit 2
fi
artifacts="$(realpath -e -- "$1")"
site="$(realpath -ms -- "$2")"
cd "$ROOT"
exec python3 -m scripts.release.feed_site "$artifacts" "$site"
