#!/bin/sh

# config_list_foreach 不传回回调的退出状态。逐项记录错误，不能被后续的合法项覆盖。
check_derp_peer() {
	case "$1" in
		derp://*) valid_service_host host "${1#derp://}" || bad_peer=1 ;;
		*) bad_peer=1 ;;
	esac
	has_peer=1
}

valid_derp_map() {
	local location="$1"
	case "$location" in
		*[[:cntrl:]]*) return 1 ;;
		/?*) return 0 ;;
		*[[:space:]]*|*\\*|*'#'*) return 1 ;;
		http://*|https://*)
			location="${location#*://}"
			valid_service_host host "${location%%[/?]*}"
			;;
		*) return 1 ;;
	esac
}

# 只检查与 DERP 安全要求冲突的参数。其余列表项仍按原顺序、原边界传给 Core。
check_derp_arg() {
	case "$previous" in
		--secure-mode|--enable-encryption) [ "$1" != false ] || bad_args=1 ;;
		--disable-encryption|-u) [ "$1" = false ] || bad_args=1 ;;
	esac
	case "$1" in
		--credential|--credential[=[:space:]]*|--secure-mode[=[:space:]]false|--enable-encryption[=[:space:]]false|\
		--disable-encryption[=[:space:]]true|-utrue|-u[=[:space:]]true)
			bad_args=1 ;;
	esac
	previous="$1"
}

check_derp_config() {
	local name secret disable_encryption has_peer=0 bad_peer=0 previous="" bad_args=0
	config_get name "$SECTION" network_name
	config_get secret "$SECTION" network_secret
	config_get disable_encryption "$SECTION" disable_encryption 0
	# C 区域按字节计量密钥。名称按 UTF-8 起始字节计数，非 ASCII 密钥类别由 Core 校验。
	if ! printf '%s\n%s\n' "$name" "$secret" | LC_ALL=C awk '
		NR == 1 {
			sub(/^[[:space:]]+/, ""); sub(/[[:space:]]+$/, "")
			ok=tolower($0) !~ /^(default|easytier|mesh|network|test|vpn)$/
			gsub(/[\200-\277]/, "")
			ok=ok && length($0) >= 3 && length($0) <= 64
		}
		NR == 2 {
			ok=ok && length($0) >= 16 && /[^[:space:]]/
			if (!/[\200-\377]/) ok=ok && !(/^[a-z]+$/ || /^[A-Z]+$/ || /^[0-9]+$/ || /^[^a-zA-Z0-9]+$/)
		}
		END { exit !(ok && NR == 2) }
	'; then
		logger -t easytier "DERP requires a unique network name and a strong network secret of at least 16 bytes"
		return 1
	fi
	config_list_foreach "$SECTION" extra_args check_derp_arg
	case "$previous" in --disable-encryption|-u) bad_args=1 ;; esac
	if [ "$disable_encryption" = 1 ] || [ "$bad_args" = 1 ]; then
		logger -t easytier "DERP requires secure mode, encryption and network authentication without --credential"
		return 1
	fi
	config_list_foreach "$SECTION" derp_peers check_derp_peer
	if [ "$bad_peer" = 1 ] || { [ "$has_peer" = 0 ] && [ -z "$derp_map" ]; }; then
		logger -t easytier "DERP requires derp://host[:port] peers or a DERP map"
		return 1
	fi
	if [ -n "$derp_map" ] && ! valid_derp_map "$derp_map"; then
		logger -t easytier "DERP map must be an HTTP(S) URL or an absolute path"
		return 1
	fi
}

check_stun_v6() {
	valid_service_host hostport "$1" || bad_stun=1
}

# 仅传递有网段的 DHCP 参数，不加载用户 TOML。由当前 Core 校验主机位、前缀与地址范围。
check_dhcp_cidrs() {
	local binary="$1"
	shift
	case "$dhcp_cidr" in
		'') ;;
		*[!0-9./]*) return 1 ;;
		*.*.*.*/*) set -- -d "$dhcp_cidr" ;;
		*) return 1 ;;
	esac
	case "$dhcpv6_cidr" in
		'') ;;
		*[!0-9a-fA-F:./]*) return 1 ;;
		*:*/*) set -- "$@" --dhcpv6 "$dhcpv6_cidr" ;;
		*) return 1 ;;
	esac
	[ "$#" = 0 ] || timeout 5 "$binary" --check-config --config-file /dev/null "$@" >/dev/null 2>&1
}

# 新选项只在命令行模式生效。降级时仅调整本次启动参数，不修改 UCI。
# shellcheck disable=SC2154
prepare_cli_options() {
	local version ip6addr bad_stun=0
	config_get ip_dhcp "$SECTION" ip_dhcp 0
	config_get dhcp_cidr "$SECTION" dhcp_cidr
	[ "$ip_dhcp" = 1 ] || dhcp_cidr=""
	config_get dhcpv6 "$SECTION" dhcpv6 0
	config_get dhcpv6_cidr "$SECTION" dhcpv6_cidr
	[ "$dhcpv6" = 1 ] || dhcpv6_cidr=""
	config_get compression "$SECTION" comp
	config_get udp_fec "$SECTION" enable_udp_fec 0
	config_get stun_v6 "$SECTION" stun_servers_v6
	config_get derp_enabled "$SECTION" derp_enabled 0
	read_cli_overlay_options
	[ -n "$dhcp_cidr" ] || [ "$dhcpv6" = 1 ] || [ "$compression" = lzo ] ||
		[ "$udp_fec" = 1 ] || [ -n "$stun_v6" ] || [ "$derp_enabled" = 1 ] || uses_cli_overlay || return 0

	version="$(service_version "$easytierbin" easytier-core)"
	filter_cli_overlay_options "$version"
	if [ "$derp_enabled" = 1 ]; then
		if ! version_at_least "$version" 2.7.2; then
			logger -t easytier "DERP requires EasyTier Core 2.7.2 or newer (installed: ${version:-unknown}); refusing startup"
			return 1
		fi
		config_get derp_map "$SECTION" derp_map
		check_derp_config || return 1
	fi
	if [ -n "$stun_v6" ]; then
		if ! version_at_least "$version" 2.7.0; then
			logger -t easytier "Ignoring IPv6 STUN servers: EasyTier Core 2.7.0 or newer required (installed: ${version:-unknown})"
			stun_v6=""
		else
			config_list_foreach "$SECTION" stun_servers_v6 check_stun_v6
			if [ "$bad_stun" = 1 ]; then
				logger -t easytier "IPv6 STUN servers require host:port or [IPv6]:port"
				return 1
			fi
		fi
	fi
	[ -n "$dhcp_cidr" ] || [ "$dhcpv6" = 1 ] || [ "$compression" = lzo ] || [ "$udp_fec" = 1 ] || return 0
	if ! version_at_least "$version" 2.7.1; then
		logger -t easytier "Ignoring configured DHCP CIDR, DHCPv6, LZO and UDP FEC options: EasyTier Core 2.7.1 or newer required (installed: ${version:-unknown})"
		dhcp_cidr=""
		dhcpv6=0
		[ "$compression" != lzo ] || compression=""
		udp_fec=0
		return 0
	fi
	if [ -n "$dhcp_cidr" ] && [ -n "$ipaddr" ]; then
		logger -t easytier "A DHCP CIDR cannot be combined with a static IPv4 address"
		return 1
	fi
	if [ "$dhcpv6" = 1 ]; then
		config_get ip6addr "$SECTION" ip6addr
		if [ -n "$ip6addr" ]; then
			logger -t easytier "DHCPv6 cannot be combined with a static IPv6 address"
			return 1
		fi
	fi
	if ! check_dhcp_cidrs "$easytierbin"; then
		logger -t easytier "EasyTier Core failed to validate the initial DHCP or DHCPv6 subnet"
		return 1
	fi
}

# shellcheck disable=SC2154
append_cli_dhcp() {
	if [ "$ip_dhcp" = 1 ]; then
		procd_append_param command -d
		[ -z "$dhcp_cidr" ] || procd_append_param command "$dhcp_cidr"
	fi
	if [ "$dhcpv6" = 1 ]; then
		procd_append_param command --dhcpv6
		[ -z "$dhcpv6_cidr" ] || procd_append_param command "$dhcpv6_cidr"
	fi
}

# shellcheck disable=SC2154
append_cli_derp() {
	[ "$derp_enabled" = 1 ] || return 0
	# Core 启用 DERP 时自动开启安全模式，无须在用户的 extra_args 外重复指定。
	config_list_foreach "$SECTION" derp_peers append_list_value -p
	append_value --derp-map "$derp_map"
}

# shellcheck disable=SC2154
append_cli_transport() {
	[ "$compression" = none ] || append_value --compression "$compression"
	if [ "$udp_fec" = 1 ]; then
		procd_append_param command --enable-udp-fec
		append_uci_flag enable_udp_fec_kcp --enable-udp-fec-kcp
		append_uci_flag enable_udp_fec_quic --enable-udp-fec-quic
	fi
	if [ -n "$stun_v6" ]; then
		config_list_foreach "$SECTION" stun_servers_v6 append_list_value --stun-servers-v6
	fi
}
