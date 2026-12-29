#!/bin/sh

# Core 三种启动方式共用配置预检、procd 实例和网络策略。
CONFIG_FILE=/etc/easytier/config.toml

check_vpn_portal() {
	local portal="$1" key="$2" listener port key_body
	[ -n "$portal" ] || return 0
	case "$portal" in
		wg://*) listener="${portal#wg://}" ;;
		*) logger -t easytier "VPN portal requires wg://IP:PORT in EasyTier 2.7.0"; return 1 ;;
	esac
	case "$listener" in
		''|*/*|*\?*|*\#*|*@*|*[[:space:]]*)
			logger -t easytier "Migrate the VPN portal to wg://IP:PORT, a private key and named vpn_portal_clients; export new client configurations"
			return 1
			;;
	esac
	port="${listener##*:}"
	case "$listener" in
		\[*\]:*|*.*.*.*:*) ;;
		*) logger -t easytier "VPN portal requires an IP address and port"; return 1 ;;
	esac
	case "$port" in
		''|*[!0-9]*) logger -t easytier "VPN portal requires a numeric port"; return 1 ;;
	esac
	[ "${#port}" -le 5 ] && [ "$port" -ge 1 ] && [ "$port" -le 65535 ] || {
		logger -t easytier "VPN portal port must be between 1 and 65535"
		return 1
	}
	# 32 字节私钥使用规范的 base64 编码；不将私钥写入命令行或日志。
	key_body="${key%=}"
	if [ "${#key}" -ne 44 ] || [ "$key" = "$key_body" ]; then
		logger -t easytier "VPN portal requires a base64 encoded 32-byte vpn_portal_private_key"
		return 1
	fi
	case "$key_body" in
		*[!A-Za-z0-9+/]*) logger -t easytier "VPN portal private key is not valid base64"; return 1 ;;
	esac
	case "$key_body" in
		*[AEIMQUYcgkosw048]) return 0 ;;
	esac
	logger -t easytier "VPN portal private key is not valid base64"
	return 1
}

# shellcheck disable=SC2154
check_core_toml() {
	[ -r "$CONFIG_FILE" ] || {
		logger -t easytier "Configuration file $CONFIG_FILE is missing"
		return 1
	}
	"$easytierbin" --check-config --config-file "$CONFIG_FILE" >/dev/null 2>&1 || {
		logger -t easytier "Configuration file validation failed"
		return 1
	}
}

get_machine_id() {
	local id_file="$1" uuid_file="$2" machine_id
	machine_id="$(cat "$id_file" 2>/dev/null)"
	[ -n "$machine_id" ] || {
		machine_id="$(cat "$uuid_file" 2>/dev/null)"
		[ -z "$machine_id" ] || printf '%s\n' "$machine_id" >"$id_file"
	}
	printf '%s' "$machine_id"
}

append_core_web_config() {
	local web_config machine_id
	config_get web_config "$SECTION" web_config
	# 保留旧版官方账号简写的语义，运行时补全 URL，不改写用户的 UCI 值。
	case "$web_config" in
		''|*://*) ;;
		*) web_config="udp://config-server.easytier.cn:22020/$web_config" ;;
	esac
	# Web 模式需要稳定的机器 ID，仅首次缺失时生成并保存。
	machine_id="$(get_machine_id /etc/easytier/et_machine_id /proc/sys/kernel/random/uuid)"
	append_value --machine-id "$machine_id"
	append_value -w "$web_config"
	append_uci_value desvice_name --hostname
}

# config_list_foreach 先传递原始列表项，再传递调用处指定的选项名。
append_list_value() { procd_append_param command "$2" "$1"; }
append_extra_arg() {
	if [ "$1" = --disable-env-parsing ] && uses_cli_overlay; then return 0; fi
	procd_append_param command "$1"
}

# shellcheck disable=SC2154
append_core_network() {
	local relay_network
	append_uci_value network_name --network-name
	append_uci_value network_secret --network-secret
	append_value -i "$ipaddr"
	append_uci_value ip6addr --ipv6
	append_cli_dhcp
	config_list_foreach "$SECTION" peeradd append_list_value -p
	append_cli_derp
	config_list_foreach "$SECTION" proxy_network append_list_value -n
	config_list_foreach "$SECTION" exit_nodes append_list_value --exit-nodes
	config_list_foreach "$SECTION" manual_routes append_list_value --manual-routes
	config_get relay_network "$SECTION" relay_network 0
	if [ "$relay_network" = 1 ]; then
		if [ -n "$(uci -q get 'easytier.@easytier[0].whitelist')" ]; then
			config_list_foreach "$SECTION" whitelist append_list_value --relay-network-whitelist
		else
			procd_append_param command --relay-network-whitelist
		fi
	fi
	config_list_foreach "$SECTION" port_forward append_port_forward
	append_uci_value rpc_portal -r
	append_uci_value rpc_portal_whitelist --rpc-portal-whitelist
}

# shellcheck disable=SC2154
append_core_listeners() {
	if ! cli_listeners_enabled; then
		procd_append_param command --no-listener
		return
	fi
	config_list_foreach "$SECTION" mapped_listeners append_list_value --mapped-listeners
	[ -z "$tcp_port" ] || procd_append_param command -l "tcp:$tcp_port" -l "udp:$tcp_port"
	[ -z "$udp_port" ] || procd_append_param command -l "udp:$udp_port"
	[ -z "$ws_port" ] || procd_append_param command -l "ws:$ws_port"
	[ -z "$wss_port" ] || procd_append_param command -l "wss:$wss_port"
	[ -z "$wg_port" ] || procd_append_param command -l "wg:$wg_port"
	[ -z "$quic_port" ] || procd_append_param command -l "quic:$quic_port"
}

# multi_thread 和 bind_device 关闭时也要给 Core 传入显式布尔值。
append_core_boolean() {
	local value
	config_get value "$SECTION" "$1" 0
	if [ "$value" = 1 ]; then
		procd_append_param command "$2" true
	else
		procd_append_param command "$2" false
	fi
}

append_core_flags() {
	append_core_boolean multi_thread --multi-thread
	append_uci_flag disable_encryption -u
	append_uci_flag no_tun --no-tun
	append_uci_flag smoltcp --use-smoltcp
	append_uci_flag disable_ipv6 --disable-ipv6
	append_uci_flag latency_first --latency-first
	append_uci_flag exit_node --enable-exit-node
	append_uci_flag disable_p2p --disable-p2p
	append_uci_flag relay_all --relay-all-peer-rpc
	append_uci_flag kcp_proxy --enable-kcp-proxy
	append_uci_flag kcp_input --disable-kcp-input
	append_uci_flag proxy_forward --proxy-forward-by-system
	append_uci_flag accept_dns --accept-dns true
	append_uci_flag private_mode --private-mode true
	append_uci_flag quic_proxy --enable-quic-proxy
	append_uci_flag quic_input --disable-quic-input
	append_uci_flag p2p_only --p2p-only
	append_uci_flag disable_tcp --disable-tcp-hole-punching
	append_uci_flag disable_udp --disable-udp-hole-punching
	append_uci_flag disable_sym --disable-sym-hole-punching
	append_uci_flag disable_relay_kcp --disable-relay-kcp true
	append_uci_flag relay_kcp --enable-relay-foreign-network-kcp true
	append_uci_flag disable_upnp --disable-upnp
	append_uci_flag lazy_p2p --lazy-p2p
	append_uci_flag need_p2p --need-p2p
	append_uci_flag disable_relay_quic --disable-relay-quic true
	append_uci_flag relay_quic --enable-relay-foreign-network-quic true
}

# shellcheck disable=SC2154
append_core_cli() {
	local vpn_portal="$1"
	if uses_cli_overlay; then
		procd_append_param command -c "$CLI_OVERLAY" --disable-env-parsing
		procd_set_param file "$CLI_OVERLAY"
	fi
	append_core_network
	append_core_listeners
	append_uci_value external_node -e
	append_uci_value desvice_name --hostname
	append_uci_value instance_name -m
	append_value --vpn-portal "$vpn_portal"
	[ -z "$vpn_portal" ] || config_list_foreach "$SECTION" vpn_portal_clients append_list_value --vpn-portal-client
	append_uci_value mtu --mtu
	append_uci_value default_protocol --default-protocol -
	append_value --dev-name "$tunname"

	append_core_flags
	append_uci_value multi_thread_count --multi-thread-count
	append_uci_value socks_port --socks5
	append_cli_transport
	append_core_boolean bind_device --bind-device
	append_uci_value foreign_relay_bps_limit --foreign-relay-bps-limit
	append_uci_value encryption_algorithm --encryption-algorithm aes-gcm
	append_uci_value udp_white_port --udp-whitelist
	append_uci_value tcp_white_port --tcp-whitelist
	append_uci_value tld_dns_zone --tld-dns-zone
	append_uci_value instance_recv_bps_limit --instance-recv-bps-limit
	append_uci_value socket_mark --socket-mark
	config_list_foreach "$SECTION" stun_servers append_list_value --stun-servers
	config_list_foreach "$SECTION" tcp_stun_servers append_list_value --tcp-stun-servers
	config_list_foreach "$SECTION" extra_args append_extra_arg
}

# load_config assigns these service globals through OpenWrt's config_get callbacks.
# shellcheck disable=SC2154
start_core() {
	[ "$enabled" = 1 ] || { cleanup_core_configuration; return 0; }
	[ -x "$easytierbin" ] || {
		logger -t easytier "EasyTier Core is enabled but $easytierbin is not installed or executable"
		cleanup_core_configuration
		return 1
	}

	# 启动前只校验当前模式实际使用的配置。
	local tz="" vpn_portal="" vpn_key=""
	# 本次启动的状态由 service-overlay.sh 读取，避免跨模式保留。
	# shellcheck disable=SC2034
	local use_dns_records=0 use_port_comments=0
	case "$etcmd" in
		config) check_core_toml || { cleanup_core_configuration; return 1; } ;;
		web) ;;
		*)
			config_get vpn_portal "$SECTION" vpn_portal
			config_get vpn_key "$SECTION" vpn_portal_private_key
			check_vpn_portal "$vpn_portal" "$vpn_key" || { cleanup_core_configuration; return 1; }
			prepare_cli_options || { cleanup_core_configuration; return 1; }
			;;
	esac
	if uses_cli_overlay; then
		install_cli_overlay || { cleanup_core_configuration; return 1; }
	else
		cleanup_cli_overlay
	fi
	[ -e /etc/localtime ] || tz="$(cat /etc/TZ 2>/dev/null || cat /var/etc/TZ 2>/dev/null || true)"

	procd_open_instance easytier_core
	set --
	[ -z "$tz" ] || set -- "$@" "TZ=$tz"
	[ -z "$vpn_portal" ] || set -- "$@" "ET_VPN_PORTAL_PRIVATE_KEY=$vpn_key"
	[ "$#" -eq 0 ] || procd_set_param env "$@"

	if [ "$etcmd" = config ]; then
		procd_set_param command "$easytierbin" -c "$CONFIG_FILE" --console-log-level "$log_level"
	else
		procd_set_param command "$easytierbin"
		if [ "$etcmd" = web ]; then
			append_core_web_config
		else
			append_core_cli "$vpn_portal"
		fi
		procd_append_param command --console-log-level "$log_level"
	fi
	procd_set_param limits core="unlimited" nofile="1000000 1000000"
	procd_set_param stdout 1
	procd_set_param stderr 1
	procd_set_param respawn 3600 5 5
	procd_close_instance

	setup_network
	start_watchdog
}
