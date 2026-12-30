#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$work"

cat > Config-build.in <<'EOF'
config PACKAGE_kmod-usb-core
	tristate
	default m

config PACKAGE_kmod-tun
	bool
	default y

config TARGET_x86_64
	bool
	default y
EOF

# Model the SDK's dependency selection after inspecting its configuration seed.
cat > Makefile <<'EOF'
defconfig:
	@grep -qx 'CONFIG_LUCI_LANG_zh_Hans=y' .config
	@grep -qx 'CONFIG_PACKAGE_luci-app-easytier=m' .config
	@grep -qx 'CONFIG_PACKAGE_easytier=m' .config
	@grep -qx 'CONFIG_PACKAGE_easytier-noweb=m' .config
	@echo 'CONFIG_PACKAGE_kmod-tun=m' >> .config
	@echo 'CONFIG_PACKAGE_luci-i18n-easytier-zh-cn=m' >> .config
	@echo "$(TARGET_CONFIG)" >> .config
EOF

configure() {
	"$root/.github/scripts/configure-sdk.sh" easytier easytier-noweb luci-app-easytier
}

TARGET_CONFIG=CONFIG_EASYTIER_INCLUDE_WEBCONSOLE=y configure
[[ "$(grep -c '^CONFIG_CCACHE' .config)" == 0 ]]
[[ "$(grep -c 'default n' Config-build.in)" == 2 ]]
grep -A2 '^config TARGET_x86_64$' Config-build.in | grep -q 'default y'
for flag in ALL ALL_KMODS ALL_NONSHARED AUTOREMOVE; do
	grep -qx "# CONFIG_${flag} is not set" .config
done
grep -Fxq 'CONFIG_LOCALMIRROR="file:///artifacts/.sdk-dl;https://sources.cdn.openwrt.org"' .config
mkdir -p staging_dir/host/bin
cat > staging_dir/host/bin/ccache <<'EOF'
#!/usr/bin/env bash
echo "$CCACHE_DIR $*" >> ccache.log
EOF
chmod +x staging_dir/host/bin/ccache
INDEX='' TARGET_CONFIG=CONFIG_mips=y configure
grep -qx 'CONFIG_CCACHE=y' .config
grep -Fxq 'CONFIG_CCACHE_DIR="/artifacts/.sdk-ccache"' .config
INDEX=1 TARGET_CONFIG=CONFIG_mipsel=y configure
[[ "$(grep -c '^CONFIG_CCACHE' .config)" == 0 ]]
[[ "$(cat ccache.log)" == '/artifacts/.sdk-ccache --zero-stats' ]]
if TARGET_CONFIG=CONFIG_x86_64=y configure 2>error.log; then
	echo 'Expected a missing Web console to fail the SDK check' >&2
	exit 1
fi
grep -q 'Web console' error.log
