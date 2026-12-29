#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# Binary destination paths use the same restricted character set as the router.
export TMPDIR=/tmp
# shellcheck source=tests/lib/shell/fixtures.sh
. "$ROOT/tests/lib/shell/fixtures.sh"
# shellcheck source=luci-app-easytier/root/usr/share/easytier/manage-upload.sh
. "$ROOT/luci-app-easytier/root/usr/share/easytier/manage-upload.sh"

mkdir "$TMP/bin"
UPLOAD="$TMP/upload"
CORE="$TMP/bin/easytier-core"
CLI="$TMP/bin/easytier-cli"
WEB="$TMP/bin/easytier-web"

error() { echo "$1" >&2; exit 1; }
success() { printf '%s\n' "$1" >"$TMP/success"; }

config_value() {
	case "$1" in
		easytierbin) printf '%s\n' "$CORE" ;;
		webbin) printf '%s\n' "$WEB" ;;
		*) return 1 ;;
	esac
}

# Observe work directories created by the installer, including the EXIT trap's cleanup.
mktemp() {
	if [[ "$*" == '-d /tmp/easytier-install.XXXXXX' ]]; then
		command mktemp -d "$TMP/staging.XXXXXX"
	else
		command mktemp "$@"
	fi
}

# Check the version command without executing a fixture as native code.
timeout() {
	[[ $# == 3 && "$1" == 10 && "$3" == -V && -x "$2" ]] || return 1
	case "${VERSION_MODE:-ok}" in
		timeout) return 124 ;;
		unknown) echo 'unrelated tool' ;;
		*) echo 'EasyTier test binary' ;;
	esac
}

# Inject only the requested replacement failure. Backup and restore moves must still work.
mv() {
	local -a args=("$@")
	local source="${args[-2]}" destination="${args[-1]}"
	if [[ "$source" == */.easytier-install.* ]]; then
		printf '%s\n' "${destination##*/}" >>"$TMP/replacements"
		if [[ "$destination" == "${FAIL_DESTINATION:-}" ]]; then
			printf '%s\n' "$destination" >"$TMP/injected"
			if [[ "${INTERRUPT:-}" == 1 ]]; then exit 75; fi
			return 1
		fi
	fi
	command mv "$@"
}

# Distinct ELF headers catch swapping two destinations. No actual programs are executed.
python3 - "$TMP" <<'PY'
import io
from pathlib import Path
import sys
import tarfile
import zipfile

root = Path(sys.argv[1])
files = {}
for name in ("easytier-core", "easytier-cli", "easytier-web-embed"):
    payload = b"\x7fELF" + name.encode()
    (root / name).write_bytes(payload)
    files[f"release/{name}"] = payload

for extension, mode in (("tar", "w"), ("tar.gz", "w:gz"), ("tgz", "w:gz")):
    with tarfile.open(root / f"release.{extension}", mode) as archive:
        for name, payload in files.items():
            member = tarfile.TarInfo(name)
            member.size = len(payload)
            archive.addfile(member, io.BytesIO(payload))

core = files["release/easytier-core"]
for mode, entries in {
    "release": files,
    "core-only": {"release/easytier-core": core},
    "noweb": {name: data for name, data in files.items() if not name.endswith("easytier-web-embed")},
    "absolute": {"/absolute/easytier-core": core},
    "parent": {"../easytier-core": core},
    "unknown": {"easytier-core": core, "unexpected.txt": b"unexpected"},
    "duplicate": {"one/easytier-core": core, "two/easytier-core": core},
    "invalid-elf": {"easytier-core": core, "easytier-cli": b"invalid"},
}.items():
    with zipfile.ZipFile(root / f"{mode}.zip", "w") as archive:
        for name, payload in entries.items():
            archive.writestr(name, payload)
PY

prepare_install() {
	cp "$TMP/$1" "$UPLOAD"
	printf 'previous core\n' >"$CORE"
	printf 'previous cli\n' >"$CLI"
	printf 'previous web\n' >"$WEB"
	: >"$TMP/replacements"
	: >"$TMP/injected"
	: >"$TMP/success"
}

assert_clean() {
	[[ ! -e "$UPLOAD" && ! -L "$UPLOAD" ]] || fail "Upload was not removed"
	local -a leftovers=("$TMP"/staging.* "$TMP/bin"/.easytier-install.* "$TMP/bin"/*.easytier-backup-*)
	[[ ${#leftovers[@]} == 0 ]] || fail "Installation left temporary files: ${leftovers[*]}"
}

assert_rejected() {
	if (install_upload "$1") 2>"$TMP/rejection"; then fail "$1 should have been rejected"; fi
	[[ -s "$TMP/rejection" && ! -s "$TMP/success" ]] || fail "$1 did not report failure"
	[[ "$(cat "$CORE")" == 'previous core' ]] || fail "Core changed after failure"
	[[ "$(cat "$CLI")" == 'previous cli' ]] || fail "CLI changed after failure"
	[[ "$(cat "$WEB")" == 'previous web' ]] || fail "Web changed after failure"
	assert_clean
}

assert_installed() {
	[[ -s "$TMP/success" && -x "$1" ]] || fail "Missing or non-executable $1"
	cmp -s "$1" "$TMP/$2" || fail "$2 was not installed at $1"
}

shopt -s nullglob
for name in easytier-core easytier-cli easytier-web-embed; do
	prepare_install "$name"
	(install_upload "$name")
	case "$name" in
		easytier-core) assert_installed "$CORE" "$name" ;;
		easytier-cli) assert_installed "$CLI" "$name" ;;
		easytier-web-embed) assert_installed "$WEB" "$name" ;;
	esac
	assert_clean
done

# A release archive may contain just one supported program.
prepare_install core-only.zip
(install_upload core-only.zip)
assert_installed "$CORE" easytier-core
[[ "$(cat "$CLI")" == 'previous cli' && "$(cat "$WEB")" == 'previous web' ]] || fail "Core-only ZIP changed CLI or Web"
assert_clean

prepare_install noweb.zip
(install_upload noweb.zip)
assert_installed "$CORE" easytier-core
assert_installed "$CLI" easytier-cli
[[ "$(cat "$WEB")" == 'previous web' ]] || fail "Core and CLI ZIP changed Web"
assert_clean

for extension in zip tar tar.gz tgz; do
	prepare_install "release.$extension"
	(install_upload "release.$extension")
	assert_installed "$CORE" easytier-core
	assert_installed "$CLI" easytier-cli
	assert_installed "$WEB" easytier-web-embed
	assert_clean
done

for mode in absolute parent unknown duplicate invalid-elf; do
	prepare_install "$mode.zip"
	assert_rejected "$mode.zip"
	[[ ! -s "$TMP/replacements" ]] || fail "Invalid archive reached commit"
done
for VERSION_MODE in timeout unknown; do
	prepare_install easytier-core
	assert_rejected easytier-core
done
unset VERSION_MODE

prepare_install easytier-core
ln -sf "$TMP/easytier-core" "$UPLOAD"
assert_rejected easytier-core
prepare_install easytier-core
: >"$UPLOAD"
assert_rejected easytier-core
prepare_install easytier-core
MAX_UPLOAD_SIZE=1 assert_rejected easytier-core

# A staging failure would also leave previous files in place. Require evidence that the
# first replacement happened and the requested move actually failed before rollback.
for FAIL_DESTINATION in "$CORE" "$CLI" "$WEB"; do
	prepare_install release.zip
	assert_rejected release.zip
	[[ "$(cat "$TMP/injected")" == "$FAIL_DESTINATION" ]] || fail "Requested move failure did not occur"
	if [[ "$FAIL_DESTINATION" == "$CLI" ]]; then
		[[ "$(cat "$TMP/replacements")" == $'easytier-core\neasytier-cli' ]] || fail "Unexpected replacement order"
	fi
done

# Exiting during a replacement also exercises rollback via the installer's EXIT trap.
# Core did not exist before this attempt, so the rollback must remove it.
prepare_install release.zip
rm "$CORE"
FAIL_DESTINATION="$CLI"
INTERRUPT=1
if (install_upload release.zip); then
	fail "Interrupted installation succeeded"
else
	[[ $? == 75 ]] || fail "Installation ended before the injected interruption"
fi
[[ ! -e "$CORE" ]] || fail "Interrupted installation left a new file behind"
[[ "$(cat "$CLI")" == 'previous cli' && "$(cat "$WEB")" == 'previous web' ]] || fail "Interrupted installation lost files"
assert_clean

echo "Upload validation and transaction regression checks passed."
