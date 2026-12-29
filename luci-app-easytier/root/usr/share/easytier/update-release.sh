#!/bin/sh

# 与 easytier/arch.mk 对齐。ARM 的浮点 ABI 由固件决定，不能从 uname 推断。
release_arch() {
	local target
	target="$(sed -n 's/^DISTRIB_ARCH=//p' /etc/openwrt_release 2>/dev/null)" || return 1
	case "$target" in
		\'*\'|\"*\") target="${target#?}"; target="${target%?}" ;;
	esac
	case "$target" in
		aarch64_generic|aarch64_cortex-a53|aarch64_cortex-a72) echo aarch64 ;;
		arm_arm926ej-s|arm_fa526|arm_xscale) echo arm ;;
		arm_arm1176jzf-s_vfp) echo armhf ;;
		arm_cortex-a7|arm_cortex-a9) echo armv7 ;;
		arm_cortex-a5_vfpv4|arm_cortex-a7_neon-vfpv4|arm_cortex-a8_vfpv3|\
		arm_cortex-a9_neon|arm_cortex-a9_vfpv3-d16|arm_cortex-a15_neon-vfpv4) echo armv7hf ;;
		mips_24kc|mips_mips32) echo mips ;;
		mipsel_24kc|mipsel_24kc_24kf|mipsel_74kc|mipsel_mips32) echo mipsel ;;
		x86_64) echo x86_64 ;;
		*) return 1 ;;
	esac
}

# 只接受 HTTPS 域名、可选端口和普通路径。完整的发布包 URL 始终由设备生成。
custom_proxy_prefix() {
	local prefix="${1%/}/"
	[ "${#prefix}" -le 512 ] || return 1
	case "$prefix" in *[!A-Za-z0-9.:/_~-]*) return 1 ;; https://*) ;; *) return 1 ;; esac
	printf '%s\n' "${prefix#https://}" | LC_ALL=C awk -F/ '
		{
			parts = split($1, host, ":")
			if (parts > 2 || length(host[1]) > 253) exit 1
			if (parts == 2 && (host[2] !~ /^[1-9][0-9]*$/ || host[2]+0 > 65535)) exit 1
			n = split(host[1], label, ".")
			if (n < 2 || label[n] !~ /^[a-zA-Z]/) exit 1
			for (i=1; i<=n; i++)
				if (length(label[i]) > 63 || label[i] !~ /^[a-zA-Z0-9-]+$/ || label[i] ~ /^-|-$/) exit 1
			for (i=2; i<NF; i++)
				if ($i !~ /^[a-zA-Z0-9._~-]+$/ || $i == "." || $i == "..") exit 1
		}
	' || return 1
	printf '%s\n' "$prefix"
}

# resolveip 输出规范化的 IP。过滤本机、内网和保留地址后固定本次连接，避免再次解析。
proxy_resolve() {
	local authority="${1#https://}" host port=443 addresses
	authority="${authority%%/*}"
	host="${authority%:*}"
	[ "$host" = "$authority" ] || port="${authority##*:}"
	addresses="$(resolveip -t 8 "$host" 2>/dev/null | awk -F '[.:]' '
		/^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/ {
			if ($1 == 0 || $1 == 10 || $1 == 127 || $1 >= 224 ||
			    ($1 == 100 && $2 >= 64 && $2 <= 127) ||
			    ($1 == 169 && $2 == 254) || ($1 == 172 && $2 >= 16 && $2 <= 31) ||
			    ($1 == 192 && ($2 == 168 || ($2 == 0 && ($3 == 0 || $3 == 2)) || ($2 == 88 && $3 == 99))) ||
			    ($1 == 198 && ($2 == 18 || $2 == 19 || ($2 == 51 && $3 == 100))) ||
			    ($1 == 203 && $2 == 0 && $3 == 113)) next
			address = $0
		}
		/^[23][0-9a-f][0-9a-f][0-9a-f]:[0-9a-f:]+$/ {
			if ($1 == "2002" || ($1 == "3fff" && length($2) <= 3)) next
			if ($1 == "2001" && ($2 == "db8" || length($2) < 3 || $2 ~ /^1[0-9a-f][0-9a-f]$/)) next
			address = "[" $0 "]"
		}
		address != "" { printf "%s%s", sep, address; sep = ","; address = "" }
	')"
	[ -n "$addresses" ] || return 1
	printf '%s:%s:%s\n' "$host" "$port" "$addresses"
}

release_fetch() {
	local url="$1" file="$2" limit="$3" seconds="$4" failure="$5"
	# 自定义加速服务须直接返回 ZIP，不允许跳转到未经检查的地址。
	if [ -n "${6:-}" ]; then
		set -- --max-redirs 0 --resolve "$6"
	else
		set -- --max-redirs 5
	fi
	curl -q -fsSL --noproxy '*' --proto '=https' --proto-redir '=https' "$@" \
		--connect-timeout 10 --max-time "$seconds" --max-filesize "$limit" \
		-o "$file" "$url" 2>/dev/null || {
		case "$?" in
			23) fail_update space ;;
			*) fail_update "$failure" ;;
		esac
	}
}

release_field() {
	local file="$WORKDIR/latest.json"
	# jsonfilter -t 对多个匹配返回类型列表，要求单个指定类型的字段。
	[ "$(jsonfilter -q -i "$file" -t "$1")" = "$2" ] || return 1
	jsonfilter -q -i "$file" -e "$1"
}

release_latest() {
	local tag name asset hash
	# 版本、大小、摘要始终直连官方 API 获取，下载代理无权指定这些值。
	release_fetch https://api.github.com/repos/EasyTier/EasyTier/releases/latest \
		"$WORKDIR/latest.json" 1048576 20 network
	[ "$(release_field '@.draft' boolean)" = false ] || fail_update metadata
	[ "$(release_field '@.prerelease' boolean)" = false ] || fail_update metadata
	tag="$(release_field '@.tag_name' string)" || fail_update metadata
	case "$tag" in *[!v0-9.]*) fail_update metadata ;; esac
	printf '%s\n' "$tag" | grep -Eq '^v(0|[1-9][0-9]{0,8})(\.(0|[1-9][0-9]{0,8})){2}$' || fail_update metadata
	VERSION="${tag#v}"

	name="easytier-linux-$ARCH-$tag.zip"
	asset="@.assets[@.name=\"$name\"]"
	[ "$(jsonfilter -q -i "$WORKDIR/latest.json" -t '@.assets')" = array ] || fail_update metadata
	[ "$(release_field "$asset.name" string)" = "$name" ] || fail_update metadata
	hash="$(release_field "$asset.digest" string)" || fail_update metadata
	case "$hash" in sha256:*) DIGEST="${hash#sha256:}" ;; *) fail_update metadata ;; esac
	case "$DIGEST" in *[!0-9a-f]*) fail_update metadata ;; esac
	[ "${#DIGEST}" -eq 64 ] || fail_update metadata
	SIZE="$(release_field "$asset.size" int)" || fail_update metadata
	case "$SIZE" in ''|0*|*[!0-9]*) fail_update metadata ;; esac
	[ "${#SIZE}" -le 9 ] && [ "$SIZE" -le 104857600 ] || fail_update metadata
}

release_download() {
	local prefix available url file="$WORKDIR/release.zip" actual pin=""
	case "$MIRROR" in
		direct) prefix="" ;;
		gh-proxy) prefix=https://gh-proxy.org/ ;;
		custom)
			prefix="$(custom_proxy_prefix "$UPDATE_PROXY")" || fail_update proxy
			pin="$(proxy_resolve "$prefix")" || fail_update proxy
			;;
		*) fail_update metadata ;;
	esac
	available="$(df -Pk "$WORKDIR" | awk 'NR == 2 { print $4 }')"
	case "$available" in ''|*[!0-9]*) fail_update space ;; esac
	[ "$available" -ge "$(((SIZE + 1023) / 1024 + 1024))" ] || fail_update space

	url="https://github.com/EasyTier/EasyTier/releases/download/v$VERSION/easytier-linux-$ARCH-v$VERSION.zip"
	release_fetch "$prefix$url" "$file" "$SIZE" 300 download "$pin"
	emit_update verifying
	[ "$(wc -c <"$file")" = "$SIZE" ] || fail_update checksum
	actual="$(sha256sum "$file")" || fail_update checksum
	[ "${actual%% *}" = "$DIGEST" ] || fail_update checksum
}
