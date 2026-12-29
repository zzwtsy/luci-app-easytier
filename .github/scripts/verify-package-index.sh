#!/usr/bin/env bash
set -euo pipefail

: "${PACKAGE_DIR:?PACKAGE_DIR must point to the SDK output directory}"
: "${SDK:?SDK is required}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
KEY_DIR="$ROOT/.github/pages/keys"

PACKAGE_DIR="$(cd "$PACKAGE_DIR" && pwd)"
cd "$ROOT"
extension="$(python3 -m scripts.build.targets sdk-field "$SDK" package_format)"
stable="$(python3 -m scripts.build.targets sdk-field "$SDK" stable)"
[[ "$stable" == true ]] || {
	echo "Signed feed verification is not configured for unstable SDK $SDK" >&2
	exit 1
}

case "$extension" in
	ipk)
		[[ -s "$PACKAGE_DIR/Packages" && -s "$PACKAGE_DIR/Packages.gz" && -s "$PACKAGE_DIR/Packages.sig" ]] || {
			echo "Missing signed opkg feed index for SDK $SDK" >&2
			exit 1
		}
		public_key="$KEY_DIR/easytier-opkg.pub"
		key_mount="$public_key:/keys/easytier-opkg.pub:ro"
		docker_command='gzip -dc /feed/Packages.gz > /tmp/Packages && /builder/staging_dir/host/bin/usign -V -q -m /tmp/Packages -p /keys/easytier-opkg.pub -x /feed/Packages.sig'
		;;
	apk)
		[[ -s "$PACKAGE_DIR/packages.adb" ]] || {
			echo "Missing apk packages.adb for SDK $SDK" >&2
			exit 1
		}
		public_key="$KEY_DIR/easytier-apk.pem"
		key_mount="$public_key:/keys/easytier-apk.pem:ro"
		docker_command='/builder/staging_dir/host/bin/apk --keys-dir /keys verify /feed/packages.adb'
		;;
	*)
		echo "No signed feed verification is configured for SDK $SDK" >&2
		exit 1
		;;
esac

[[ -s "$public_key" ]] || {
	echo "Missing public key for SDK $SDK: $public_key" >&2
	exit 1
}

docker run --rm \
	--entrypoint /bin/sh \
	-v "$PACKAGE_DIR:/feed:ro" \
	-v "$key_mount" \
	sdk -ec "$docker_command"

arch_args=()
if [[ -n "${PACKAGE_ARCH:-}" ]]; then arch_args=(--arch "$PACKAGE_ARCH"); fi
if [[ "$extension" == ipk ]]; then
	python3 -m scripts.release.package_index opkg "$PACKAGE_DIR" "${arch_args[@]}"
else
	docker run --rm \
		--entrypoint /bin/sh \
		-v "$PACKAGE_DIR:/feed:ro" \
		sdk -ec '/builder/staging_dir/host/bin/apk adbdump --format json /feed/packages.adb' \
		| python3 -m scripts.release.package_index apk "$PACKAGE_DIR" "${arch_args[@]}"
fi
