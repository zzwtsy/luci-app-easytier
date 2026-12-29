#!/usr/bin/env bash
set -euo pipefail
: "${PACKAGE_DIR:?PACKAGE_DIR must point to the SDK output directory}"
export PACKAGE_DIR
PACKAGE_DIR="$(cd "$PACKAGE_DIR" && pwd)"
cd "$(dirname "$0")/../.."
exec python3 -m scripts.build.artifacts
