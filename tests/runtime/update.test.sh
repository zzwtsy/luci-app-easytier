#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export TMPDIR=/tmp
# shellcheck source=tests/lib/shell/fixtures.sh
. "$ROOT/tests/lib/shell/fixtures.sh"
export TMP
mkdir "$TMP/bin" "$TMP/other"
core="$TMP/bin/easytier-core"
cli="$TMP/bin/easytier-cli"
web="$TMP/bin/easytier-web"
echo original >"$web"
echo upload >"$TMP/upload"

# Exercise both halves of the procd hand-off, keeping all paths in the fixture.
app="$ROOT/luci-app-easytier/root"
for file in "$app"/usr/libexec/easytier/{manage,rpc,update} "$app"/usr/share/easytier/{manage-upload,update-install,update-release}.sh; do
	sed -e "s|/usr/share/libubox/jshn.sh|$TMP/stubs.sh|" -e "s|/usr/share/easytier/|$TMP/|g" \
		-e "s|exec /usr/libexec/easytier/update|exec $TMP/update|" \
		-e "s|/var/lock/|$TMP/|g" -e "s|/var/run/easytier-update|$TMP/state|" \
		-e "s|/rom|$TMP/rom|g" -e "s|/overlay/upper|$TMP/upper|g" \
		-e "s|/tmp/easytier-update\\.|$TMP/work.|" -e "s|/tmp/easytier-upload|$TMP/upload|" \
		"$file" >"$TMP/${file##*/}"
done
chmod +x "$TMP/update"

# Model jshn with one key=value per line. No untrusted fixture code is executed.
cat >"$TMP/stubs.sh" <<'SH'
json_init() { records=""; }
json_add_string() { records="$records$1=$2
"; }
json_add_boolean() { json_add_string "$@"; }
json_add_int() { json_add_string "$@"; }
json_dump() { printf '%s\n' "$records"; }
json_load_file() { records="$(cat "$1")" || return 1; records="$records
"; }
json_get_var() { export "$1=$(printf '%s' "$records" | sed -n "s/^$2=//p")"; }
uci() {
	case "$3" in
		*easytierbin) echo "${TARGET:-$TMP/bin/easytier-core}" ;;
		*webbin) echo "${WEB:-$TMP/bin/easytier-web}" ;;
		*) echo easytier ;;
	esac
}
timeout() { [ "$3" = -V ] && tail -n 1 "$2"; }
df() {
	if [ -n "$BIN_SPACE" ] && [ "$2" = "$TMP/bin" ]; then
		printf 'header\noverlay 2000 0 %s 0%% /\n' "$BIN_SPACE"
	else
		command df "$@"
	fi
}
ubus() {
	[ "$1 $2" = "call service" ] && [ "$3" = add ] || return 1
	printf '%s\n' "$4" > "$TMP/action"
	[ -z "$REJECT_JOB" ]
}
resolveip() { [ "$3" = proxy.example.org ] && echo 8.8.8.8; }
curl() {
	while [ "$#" -gt 2 ]; do shift; done
	printf '%s\n' "$2" > "$TMP/url"
	cp "$TMP/payload.zip" "$1"
	if [ -n "$CHANGE_PATH" ]; then TARGET="$TMP/other/easytier-core"; fi
}
mv() {
	case "$*" in *".easytier-install."*"easytier-cli") [ -z "$FAIL_CLI" ] || return 1 ;; esac
	command mv "$@"
}
SH

# The release module has separate metadata and transport tests.
cat >>"$TMP/update-release.sh" <<'SH'
release_arch() { echo x86_64; }
release_latest() {
	VERSION=2.10.0
	SIZE="$(wc -c <"$TMP/payload.zip")"
	DIGEST="$(sha256sum "$TMP/payload.zip" | cut -d ' ' -f1)"
}
SH

python3 - "$TMP" <<'PY'
from pathlib import Path
from zipfile import ZipFile
import sys
root = Path(sys.argv[1])
for mode in ("ok", "partial", "wrong"):
    with ZipFile(root / f"{mode}.zip", "w") as archive:
        for name in ("core", "cli", "web", "web-embed"):
            if name == "cli" and mode == "partial":
                continue
            version = "2.9.0" if name == "cli" and mode == "wrong" else "2.10.0"
            archive.writestr("easytier-linux-x86_64/easytier-" + name,
                             f"\x7fELF\neasytier-{name} {version}-abcd1234\n")
PY

manage() { /bin/sh "$TMP/manage" "$@"; }
worker() { "$TMP/update" run; }
field() { /bin/sh "$TMP/rpc" update-status | sed -n "s/^$1=//p" | tail -n 1; }
reject() { if "$@" >/dev/null; then fail "Unexpected success: $*"; fi; }
check() {
	manage check-update >"$TMP/reply"
	[[ "$(field state)" == checking ]]
	worker
	id="$(field id)"
	grep -Fxq "id=$id" "$TMP/reply"
}
install() { manage install-update "$id" "$@" >"$TMP/reply"; }
unchanged() {
	grep -Fq '2.9.0' "$core" || fail 'Previous Core was not preserved'
	grep -Fq '2.9.0' "$cli" || fail 'Previous CLI was not preserved'
	[[ "$(cat "$web")" == original && "$(cat "$TMP/upload")" == upload ]]
	if compgen -G "$TMP/bin/.easytier-install.*" || compgen -G "$TMP/bin/*.easytier-backup-*" ||
		compgen -G "$TMP/work.*"; then fail 'Installer left temporary files'; fi
}

cp "$TMP/ok.zip" "$TMP/payload.zip"
reject manage check-update extra
reject manage install-update bogus direct
REJECT_JOB=1 reject manage check-update
[[ "$(field reason)" == interrupted ]]
manage check-update >/dev/null
reject manage check-update
sed -i 's/^stamp=.*/stamp=1/' "$TMP/state/status.json"
[[ "$(field reason)" == interrupted ]]
check
[[ "$(field state)" == available && -z "$(field current)" ]]
python3 - "$TMP/action" <<'PY'
import sys,json
assert json.load(open(sys.argv[1])) == {"name":"easytier-update","instances":{
    "worker":{"command":["/usr/libexec/easytier/update","run"]}}}
PY
install direct
reject manage check-update
reject install direct
worker
[[ "$(field state)" == installed && -x "$core" && -x "$cli" ]]
[[ "$(field current)" == 2.10.0 && "$(field cli)" == 2.10.0 ]]
reject install direct
check
[[ "$(field state)" == current && "$(field cli)" == 2.10.0 ]]
reject install direct

printf '\177ELF\neasytier-core 2.9.0\n' >"$core"
printf '\177ELF\neasytier-cli 2.11.0\n' >"$cli"
check
[[ "$(field state)" == current ]]
reject install direct
printf '\177ELF\neasytier-cli 2.9.0\n' >"$cli"
check
[[ "$(field state)" == available ]]
reject install https://example.invalid/
reject manage install-update "$id" direct extra
reject install gh-proxy https://proxy.example.org/
reject install custom
reject install custom https://proxy.example.org/ extra
reject install custom https://127.0.0.1/
reject install custom "https://proxy.example.org/\$(id)"
reject install custom 'https://user:pass@proxy.example.org/'
reject manage install-update other direct
reject manage install-update "$id" 'direct;whoami'
( exec 8>>"$TMP/easytier-install.lock"; flock 8; reject install direct; reject manage install-upload easytier-core )
unchanged

sed -i 's/^stamp=.*/stamp=1/' "$TMP/state/status.json"
reject install direct
# Staging fits, but backing up programs from the read-only firmware layer does not.
mkdir -p "$TMP/rom$TMP/bin"
cp "$core" "$cli" "$TMP/rom$TMP/bin/"
check
install direct
BIN_SPACE=1025 reject worker
[[ "$(field reason)" == space ]]
unchanged

for fault in checksum partial wrong path web move; do
	case "$fault" in
		partial|wrong) cp "$TMP/$fault.zip" "$TMP/payload.zip" ;;
		*) cp "$TMP/ok.zip" "$TMP/payload.zip" ;;
	esac
	check
	if [[ "$fault" == checksum ]]; then
		install custom https://proxy.example.org/
	else
		install gh-proxy
	fi
	case "$fault" in
		checksum) printf x >>"$TMP/payload.zip"; reject worker; reason=checksum ;;
		partial|wrong) reject worker; reason=archive ;;
		path) CHANGE_PATH=1 reject worker; reason=stale ;;
		web) WEB="$cli" reject worker; reason=path ;;
		move) FAIL_CLI=1 reject worker; reason=install ;;
	esac
	[[ "$(field state)" == failed && "$(field reason)" == "$reason" ]] || fail "Unexpected error for $fault"
	unchanged
done
ln -s "$core" "$TMP/other/easytier-core"
manage check-update >/dev/null
TARGET="$TMP/other/easytier-core" reject worker
[[ "$(field reason)" == path ]]
for writable in "$core" "$TMP/bin"; do
	chmod g+w "$writable"
	manage check-update >/dev/null
	reject worker
	[[ "$(field reason)" == path ]]
	chmod g-w "$writable"
done
printf '\177ELF\nunknown\n' >"$cli"
manage check-update >/dev/null
reject worker
[[ "$(field reason)" == version ]]
printf '\177ELF\neasytier-cli 2.9.0\n' >"$cli"
unchanged
check
install custom https://proxy.example.org:8443/gh
[[ "$(field state)" == downloading && -z "$(field proxy)" ]]
if grep -q 'proxy.example.org' "$TMP/action"; then fail 'Proxy passed to procd'; fi
worker
[[ "$(field state)" == installed && "$(cat "$TMP/url")" == https://proxy.example.org:8443/gh/https://github.com/EasyTier/* ]]
if grep -q 'proxy.example.org' "$TMP/state/status.json"; then fail 'Custom prefix retained after installation'; fi
[[ "$(cat "$web")" == original && "$(cat "$TMP/upload")" == upload ]]
echo "Online Core and CLI update workflow passed."
