#!/usr/bin/env bash
# Run in the SDK after installing the feed, before any package targets.
set -euo pipefail

# SDKs seed hundreds of hidden kmod symbols. A .config assignment cannot
# override those defaults. Keep the symbols so dependencies can select them.
sed -i -E '/^config PACKAGE_kmod-/,/^$/s/^([[:space:]]*default )[my]$/\1n/' Config-build.in

{
	cat <<'EOF'
# CONFIG_ALL is not set
# CONFIG_ALL_KMODS is not set
# CONFIG_ALL_NONSHARED is not set
# CONFIG_AUTOREMOVE is not set
CONFIG_LOCALMIRROR="file:///artifacts/.sdk-dl;https://sources.cdn.openwrt.org"
CONFIG_LUCI_LANG_zh_Hans=y
EOF
	# Only smoke builds can reuse object files. Indexed builds start clean.
	if [[ ${INDEX:-} != 1 && -x staging_dir/host/bin/ccache ]]; then
		# Restored caches also contain counters from the previous build.
		CCACHE_DIR=/artifacts/.sdk-ccache staging_dir/host/bin/ccache --zero-stats >/dev/null
		echo 'CONFIG_CCACHE=y'
		echo 'CONFIG_CCACHE_DIR="/artifacts/.sdk-ccache"'
	fi
	for package in "$@"; do
		printf 'CONFIG_PACKAGE_%s=m\n' "$package"
	done
} > .config
make defconfig

for package in "$@" luci-i18n-easytier-zh-cn kmod-tun; do
	grep -Eq "^CONFIG_PACKAGE_${package}=[ym]$" .config || {
		echo "SDK did not select $package" >&2
		exit 1
	}
done
if ! grep -Eq '^CONFIG_(mips|mipsel)=y$' .config; then
	grep -qx 'CONFIG_EASYTIER_INCLUDE_WEBCONSOLE=y' .config || {
		echo 'SDK did not enable the embedded Web console' >&2
		exit 1
	}
fi
echo "Selected kernel modules: $(grep -c '^CONFIG_PACKAGE_kmod-.*=[ym]$' .config)"
