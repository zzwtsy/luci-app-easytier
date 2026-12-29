#!/bin/sh

# Core 和 Web 可分别安装或降级。仅在配置了需检查版本的选项时读取本机程序。
service_version() {
	local output
	output="$(timeout 5 "$1" -V 2>/dev/null)" || return 0
	printf '%s\n' "$output" | awk -v name="$2" '
		NR == 1 {
			if (NF == 2 && ($1 == name || (name == "easytier-web" && $1 == "easytier-web-embed"))) v=$2
			else if (NF == 1) v=$1
			if (v !~ /^v?[0-9]+\.[0-9]+\.[0-9]+([-+].+)?$/) exit
			sub(/^v/, "", v); sub(/[-+].*/, "", v)
			split(v, parts, ".")
			for (i=1; i<=3; i++) if (length(parts[i]) > 9) exit
			print v
		}
	'
}

version_at_least() {
	[ -n "$1" ] && awk -v current="$1" -v minimum="$2" 'BEGIN {
		split(current, a, "."); split(minimum, b, ".")
		for (i=1; i<=3; i++)
			if (a[i]+0 != b[i]+0) exit (a[i]+0 < b[i]+0)
	}'
}

# Web 接入地址、DERP、STUN、DNS 记录和转发规则共用 IP 校验，输入不做转义展开。
valid_service_host() {
	case "$2" in ''|*[[:space:]]*) return 1 ;; esac
	printf '%s\n' "$2" | LC_ALL=C awk -v kind="$1" '
		function ipv4(s, a, i) {
			if (split(s, a, ".") != 4) return 0
			for (i=1; i<=4; i++)
				if (a[i] !~ /^(0|[1-9][0-9]*)$/ || a[i]+0 > 255) return 0
			return 1
		}
		function groups(s, a, n, i) {
			if (!length(s)) return 0
			n=split(s, a, ":")
			for (i=1; i<=n; i++)
				if (a[i] !~ /^[[:xdigit:]]+$/ || length(a[i]) > 4) return -1
			return n
		}
		function ipv6(s, a, n, left, right) {
			if (s ~ /\./) {
				n=split(s, a, ":")
				if (!ipv4(a[n])) return 0
				sub(/[^:]+$/, "0:0", s)
			}
			n=split(s, a, "::")
			if (n == 1) return groups(s) == 8
			left=groups(a[1]); right=groups(a[2])
			return n == 2 && left >= 0 && right >= 0 && left+right < 8
		}
		function host(s, a, n, i) {
			if (match(s, /:[0-9]+$/)) {
				if (RLENGTH > 6 || substr(s,RSTART+1)+0 < 1 || substr(s,RSTART+1)+0 > 65535) return 0
				s=substr(s,1,RSTART-1)
			} else if (kind == "hostport" || kind == "socket") return 0
			if (s ~ /^\[.*\]$/) return ipv6(substr(s,2,length(s)-2))
			if (kind == "socket" || s ~ /^[0-9.]+$/) return ipv4(s)
			if (!length(s) || length(s) > 253) return 0
			n=split(s, a, ".")
			for (i=1; i<=n; i++)
				if (a[i] !~ /^[a-zA-Z0-9-]+$/ || a[i] ~ /^-|-$/ || length(a[i]) > 63) return 0
			return 1
		}
		{
			if (kind == "A") exit !ipv4($0)
			if (kind == "AAAA") exit !ipv6($0)
			if (kind == "web" && tolower($0) ~ /^(udp|tcp|wss?):\/\//) sub(/^[^:]+:\/\//, "")
			exit !host($0)
		}
	'
}

# rc.common 在调用服务入口前加载防火墙、Core 和 Web 模块。
append_value() {
	local option="$1"
	local value="$2"
	# 把选项和值分别交给 procd，避免拼接命令字符串造成空格拆分或参数歧义。
	if [ -n "$value" ]; then procd_append_param command "$option" "$value"; fi
	return 0
}

# 固定的 UCI 键映射到固定选项。第三个参数指定可以交给程序默认处理的值。
append_uci_value() {
	local value
	config_get value "$SECTION" "$1"
	[ "$value" = "${3:-}" ] || append_value "$2" "$value"
}

# 开关只检查启用状态，命令行参数全部来自调用处的固定字面量。
append_uci_flag() {
	local value
	config_get value "$SECTION" "$1" 0
	shift
	[ "$value" != 1 ] || procd_append_param command "$@"
}

load_config() {
	config_load easytier
	SECTION=""
	# config_foreach calls this callback indirectly by its function name.
	# shellcheck disable=SC2317,SC2329
	find_section() { [ -n "$SECTION" ] || SECTION="$1"; }
	config_foreach find_section easytier
	[ -n "$SECTION" ] || SECTION="@easytier[0]"
	config_get enabled "$SECTION" enabled 0
	config_get easytierbin "$SECTION" easytierbin /usr/bin/easytier-core
	config_get web_enabled "$SECTION" web_enabled 0
	config_get webbin "$SECTION" webbin /usr/bin/easytier-web
	config_get etcmd "$SECTION" etcmd etcmd
	config_get log_level "$SECTION" log off
	config_get auto_config_interface "$SECTION" auto_config_interface 1
	migrate_router_input_policy "$SECTION"
	config_get auto_config_firewall "$SECTION" auto_config_firewall 1
	allow_router_input="$(uci -q get "easytier.$SECTION.allow_router_input")"
	[ -n "$allow_router_input" ] || allow_router_input=0
	config_get interface_netmask "$SECTION" interface_netmask 255.0.0.0
	config_get check "$SECTION" check 0
	config_get checktime "$SECTION" checktime 2
	config_get checkip "$SECTION" checkip
	# TOML/Web 不使用 UCI 中保留的 CLI 地址和接口名。etcmd 由 config_get 赋值。
	# shellcheck disable=SC2154
	case "$etcmd" in
		config|web) tunname=tun0; ipaddr="" ;;
		*)
			config_get tunname "$SECTION" tunname
			config_get ipaddr "$SECTION" ipaddr
			;;
	esac
	config_get tcp_port "$SECTION" tcp_port
	config_get udp_port "$SECTION" udp_port
	# TCP 端口已经包含同端口的 UDP 监听和防火墙规则。
	# shellcheck disable=SC2154
	[ "$udp_port" != "$tcp_port" ] || udp_port=""
	config_get ws_port "$SECTION" ws_port
	config_get wss_port "$SECTION" wss_port
	config_get wg_port "$SECTION" wg_port
	config_get quic_port "$SECTION" quic_port
	config_get listenermode "$SECTION" listenermode ON
	config_get et_forward "$SECTION" et_forward
}

# CLI 监听参数和 WAN 规则必须使用同一开关，不能依赖 LuCI 删除隐藏的端口。
# shellcheck disable=SC2154
cli_listeners_enabled() {
	[ "$etcmd" = etcmd ] && [ "$listenermode" = ON ]
}

# 网络接口与防火墙规则分别受 UCI 开关控制；关闭其中一项不会替用户接管另一项。
# load_config assigns these service globals through OpenWrt's config_get callbacks.
# shellcheck disable=SC2154
setup_network() {
	if [ "$auto_config_interface" = 1 ]; then
		setup_network_interface "$tunname" "$ipaddr" "$interface_netmask"
	else
		cleanup_core_interface
	fi
	setup_firewall_policy "$auto_config_firewall" "$allow_router_input" "$et_forward"
	if [ "$auto_config_firewall" = 1 ]; then
		if cli_listeners_enabled; then
			set_firewall_rules "$tcp_port" "$udp_port" "$ws_port" "$wss_port" "$wg_port" "$quic_port"
		else
			set_firewall_rules "" "" "" "" "" ""
		fi
	fi
}

cleanup_core_configuration() {
	cleanup_cli_overlay
	cleanup_core_interface
	cleanup_core_firewall_rules
}

# 看门狗由独立 procd 实例管理，主进程重启策略与连通性检查互不混用。
# shellcheck disable=SC2154
start_watchdog() {
	[ "$check" = 1 ] && [ -n "$checkip" ] || return 0
	case "$checktime" in ''|*[!0-9]*) checktime=2 ;; esac
	[ "${#checktime}" -le 2 ] && [ "$checktime" -ge 1 ] && [ "$checktime" -le 60 ] || checktime=2
	procd_open_instance easytier_watchdog
	procd_set_param command /usr/libexec/easytier/watchdog "$checktime" "$checkip"
	procd_set_param respawn 3600 5 5
	procd_close_instance
}

start_service() {
	load_config
	start_core
	start_web
	commit_firewall_changes
}

# shellcheck disable=SC2154
stop_service() {
	load_config
	if [ "$enabled" = 1 ]; then
		cleanup_cli_overlay
	else
		cleanup_core_configuration
	fi
	[ "$web_enabled" = 1 ] || cleanup_web_firewall
	commit_firewall_changes
}

service_triggers() {
	procd_add_reload_trigger easytier
}
