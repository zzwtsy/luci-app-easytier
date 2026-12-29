#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=tests/lib/shell/fixtures.sh
. "$ROOT/tests/lib/shell/fixtures.sh"
sed "s|/etc/openwrt_release|$TMP/openwrt_release|" \
	"$ROOT/luci-app-easytier/root/usr/share/easytier/update-release.sh" >"$TMP/release.sh"
# shellcheck source=luci-app-easytier/root/usr/share/easytier/update-release.sh
. "$TMP/release.sh"

# Cross-check all supported package architectures against the SDK's mapping.
python3 -c 'import json,sys; print(*json.load(open(sys.argv[1]))["release_architectures"], sep="\n")' \
	"$ROOT/config/build-targets.json" >"$TMP/targets"
while read -r target; do
	printf "DISTRIB_ARCH='%s'\n" "$target" >"$TMP/openwrt_release"
	asset="$(release_arch)" || fail "No asset for $target"
	cpu="${target%%_*}"
	floating=""
	case "$target" in
		x86_64) cpu=x86_64 ;;
		arm_*vfp*|arm_*neon*) ;;
		arm_*) floating=y ;;
	esac
	make -s -f "$ROOT/tests/packages/make/arch-mapping.mk" check ARCH="$cpu" \
		ARCH_PACKAGES="$target" CONFIG_SOFT_FLOAT="$floating" EXPECTED_ARCH="$asset"
done <"$TMP/targets"
for target in '' armv7l arm_cortex-a7_unknown mips64el x86_64-extra "\$(echo x86_64)"; do
	printf 'DISTRIB_ARCH=%s\n' "$target" >"$TMP/openwrt_release"
	if release_arch; then fail "Unexpected asset for $target"; fi
done

WORKDIR="$TMP"
ARCH=x86_64
MIRROR=direct
api=https://api.github.com/repos/EasyTier/EasyTier/releases/latest
url=https://github.com/EasyTier/EasyTier/releases/download/v2.7.2/easytier-linux-x86_64-v2.7.2.zip
printf 'zip data' >"$TMP/payload"
digest="$(sha256sum "$TMP/payload")"
digest="${digest%% *}"

fail_update() { echo "$1" >"$TMP/error"; exit 1; }
emit_update() { echo "$1" >"$TMP/state"; }
df() { printf 'header\ntmpfs 2048 0 %s 0%% /tmp\n' "${AVAILABLE:-2048}"; }
resolveip() {
	[[ "$1" == -t && "$2" == 8 && "$3" == proxy.example.org ]] || return 99
	printf '%s\n' "${DNS:-8.8.8.8}"
}
curl() {
	[[ "$1" == -q && "$*" == *"--proto =https --proto-redir =https"* ]] || return 99
	[[ "$*" == *"--connect-timeout "* && "$*" == *"--max-time "* ]] || return 99
	local file="${*: -2:1}" request="${!#}"
	[[ "$*" == *"--noproxy * "* ]] || return 99
	if [[ "$request" == https://proxy.example.org:* ]]; then
		[[ "$*" == *"--max-redirs 0 --resolve proxy.example.org:8443:8.8.8.8 "* ]] || return 99
	else
		[[ "$*" == *"--max-redirs 5 "* && "$*" != *--resolve* ]] || return 99
	fi
	echo "$request" >"$TMP/request"
	if [[ -n "${CURL_ERROR:-}" ]]; then return "$CURL_ERROR"; fi
	if [[ "$request" == "$api" ]]; then
		[[ "$*" == *"--max-filesize 1048576 "* ]] || return 99
		cp "$TMP/response" "$file"
	else
		[[ "$*" == *"--max-filesize 8 "* ]] || return 99
		cp "$TMP/payload" "$file"
	fi
}

# The browser and device share these cases, including the optional trailing slash.
while IFS='|' read -r expected input; do
	if prefix="$(custom_proxy_prefix "$input")"; then
		[[ "$expected" == ok && "$prefix" == "${input%/}/" ]] || fail "Unexpected proxy prefix: $input"
	else
		[[ "$expected" == bad ]] || fail "Rejected proxy prefix: $input"
	fi
done <"$ROOT/tests/fixtures/update-proxy.txt"
for invalid in $'https://proxy.example.org/\nnext' "https://proxy.example.org/$(printf 'a%.0s' {1..512})"; do
	if custom_proxy_prefix "$invalid"; then fail "Unsafe proxy prefix"; fi
done
DNS=$'127.0.0.1\n8.8.8.8\nfe80::1\n2606:4700:4700::1111'
[[ "$(proxy_resolve https://proxy.example.org/)" == 'proxy.example.org:443:8.8.8.8,[2606:4700:4700::1111]' ]]
unset DNS

# Use OpenWrt jsonfilter when available. Model only the two supported selectors on hosts.
if ! command -v jsonfilter >/dev/null; then
	cat >"$TMP/jsonfilter" <<'PY'
#!/usr/bin/env python3
import json, re, sys

_, quiet, flag, path, mode, selector = sys.argv
assert quiet == "-q" and flag == "-i" and mode in ("-e", "-t")
data = json.load(open(path))
asset = re.fullmatch(r'@\.assets\[@\.name="([^"]+)"\]\.(\w+)', selector)
if asset:
    name, key = asset.groups()
    values = [item[key] for item in data["assets"] if item.get("name") == name and key in item]
else:
    key = re.fullmatch(r'@\.(\w+)', selector).group(1)
    values = [data[key]] if key in data else []
if not values:
    sys.exit(1)
for value in values:
    if mode == "-t":
        print({bool:"boolean", int:"int", str:"string", list:"array", dict:"object"}[type(value)])
    else:
        print(value if isinstance(value, str) else json.dumps(value))
PY
	chmod +x "$TMP/jsonfilter"
	export PATH="$TMP:$PATH"
fi

expect_failure() {
	: >"$TMP/error"
	if ("$2") 2>/dev/null; then fail "$2 succeeded unexpectedly ($1)"; fi
	[[ "$(cat "$TMP/error")" == "$1" ]] || fail "Expected $1 from $2"
}

item="{\"name\":\"easytier-linux-x86_64-v2.7.2.zip\",\"size\":8,\"digest\":\"sha256:$digest\",\"browser_download_url\":\"https://invalid.example/\"}"
response="{\"tag_name\":\"v2.7.2\",\"draft\":false,\"prerelease\":false,\"assets\":[{\"name\":\"other.zip\"},$item]}"
for invalid in 'not-json' "${response/false/true}" "${response/prerelease\":false/prerelease\":true}" \
	"${response/false/\"false\"}" "${response//v2.7.2/v2.7.2-rc1}" "${response//v2.7.2/v2.07.2}" \
	"${response/x86_64/arm}" "${response/other.zip/easytier-linux-x86_64-v2.7.2.zip}" \
	"${response/sha256/sha512}" "${response/$digest/aaa}" "${response/digest/missing}" \
	"${response/size\":8/size\":0}" "${response/size\":8/size\":104857601}" "${response/size\":8/size\":\"8\"}"; do
	printf '%s\n' "$invalid" >"$TMP/response"
	expect_failure metadata release_latest
done
printf '%s\n' "$response" >"$TMP/response"
CURL_ERROR=28 expect_failure network release_latest
UPDATE_PROXY=https://proxy.example.org:8443/download
for MIRROR in direct gh-proxy custom; do
	release_latest
	[[ "$(cat "$TMP/request")" == "$api" && "$VERSION" == 2.7.2 && "$DIGEST" == "$digest" && "$SIZE" == 8 ]]
	release_download
	expected="$url"
	if [[ "$MIRROR" == gh-proxy ]]; then expected="https://gh-proxy.org/$url"; fi
	if [[ "$MIRROR" == custom ]]; then expected="$UPDATE_PROXY/$url"; fi
	[[ "$(cat "$TMP/request")" == "$expected" && "$(cat "$TMP/state")" == verifying ]]
	cmp "$WORKDIR/release.zip" "$TMP/payload"
done
UPDATE_PROXY=http://proxy.example.org expect_failure proxy release_download
for DNS in 0.0.0.0 127.0.0.1 10.1.2.3 100.64.0.1 192.168.1.1 172.16.0.5 169.254.1.1 224.0.0.1 \
	::1 ::ffff:127.0.0.1 fc00::1 fe80::1 2001:db8::1 2002:7f00:1::1 3fff::1; do
	expect_failure proxy release_download
done
unset DNS
MIRROR=https://invalid.example/ expect_failure metadata release_download
AVAILABLE=1 expect_failure space release_download
CURL_ERROR=23 expect_failure space release_download
CURL_ERROR=28 expect_failure download release_download
printf 'tampered' >"$TMP/payload"
expect_failure checksum release_download
printf 'short' >"$TMP/payload"
expect_failure checksum release_download
echo "Online EasyTier release checks passed."
