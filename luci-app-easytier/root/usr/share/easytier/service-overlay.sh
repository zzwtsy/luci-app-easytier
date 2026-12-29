#!/bin/sh

# CLI 只能叠加一个配置文件。仅把启动参数无法表达的字段写入私有运行时文件。
CLI_OVERLAY=/var/run/easytier-cli.toml

cleanup_cli_overlay() {
	[ ! -f "$CLI_OVERLAY" ] || rm -f "$CLI_OVERLAY"
}

uses_cli_overlay() {
	[ "$use_dns_records" = 1 ] || [ "$use_port_comments" = 1 ]
}

read_cli_overlay_options() {
	local accept_dns records forwards
	config_get accept_dns "$SECTION" accept_dns 0
	config_get records "$SECTION" dns_records
	config_get forwards "$SECTION" port_forward
	if [ "$accept_dns" = 1 ] && [ -n "$records" ]; then use_dns_records=1; fi
	case "$forwards" in *' #'*) use_port_comments=1 ;; esac
}

filter_cli_overlay_options() {
	if [ "$use_dns_records" = 1 ] && ! version_at_least "$1" 2.7.1; then
		logger -t easytier "Ignoring static DNS records: EasyTier Core 2.7.1 or newer required (installed: ${1:-unknown})"
		use_dns_records=0
	fi
	if [ "$use_port_comments" = 1 ] && ! version_at_least "$1" 2.7.2; then
		logger -t easytier "Ignoring port forwarding comments: EasyTier Core 2.7.2 or newer required (installed: ${1:-unknown})"
		use_port_comments=0
	fi
}

# 旧版 Core 仍接收原有规则的 URL，只有已写入 TOML 的规则才从参数中移除。
append_port_forward() {
	case "$1" in
		*' #'*) [ "$use_port_comments" = 1 ] || procd_append_param command --port-forward "${1%% *}" ;;
		*) procd_append_param command --port-forward "$1" ;;
	esac
}

check_overlay_arg() {
	case "$1" in
		-c*|--config-file|--config-dir|--config-file[=[:space:]]*|--config-dir[=[:space:]]*|\
		--disable-env-parsing[=[:space:]]*) conflict=1 ;;
	esac
}

valid_dns_name() {
	local name="$1" label
	if [ "$2" = zone ]; then
		case "$name" in *[!A-Za-z0-9.-]*) return 1 ;; esac
	else
		[ "$name" != @ ] || return 0
		case "$name" in *[!A-Za-z0-9._-]*) return 1 ;; esac
	fi
	[ "$2" = owner ] || name="${name%.}"
	[ "${#name}" -le 253 ] || return 1
	while :; do
		label="${name%%.*}"
		case "$label" in ''|-*|*-) return 1 ;; esac
		[ "${#label}" -le 63 ] || return 1
		[ "$name" != "$label" ] || return 0
		name="${name#*.}"
	done
}

write_dns_record() {
	local name type value extra
	case "$1" in ' '*|*' '|*[[:cntrl:]]*) return 1 ;; esac
	IFS=' ' read -r name type value extra <<EOF
$1
EOF
	[ -z "$extra" ] && valid_dns_name "$name" owner || return 1
	case "$type" in
		A|AAAA) valid_service_host "$type" "$value" || return 1 ;;
		CNAME) valid_dns_name "$value" target || return 1 ;;
		*) return 1 ;;
	esac
	printf '[[dns.zone.records]]\nname = "%s"\ntype = "%s"\nvalue = "%s"\n' "$name" "$type" "$value"
}

write_port_forward() {
	local url="${1%% *}" comment proto addresses bind dst
	case "$1" in *' #'*) ;; *) return 0 ;; esac
	case "$1" in *[[:cntrl:]]*) return 1 ;; esac
	case "$url" in tcp://*/*|udp://*/*) ;; *) return 1 ;; esac
	proto="${url%%:*}"
	addresses="${url#*://}"
	bind="${addresses%%/*}"
	dst="${addresses#*/}"
	valid_service_host socket "$bind" && valid_service_host socket "$dst" || return 1

	# 仅备注可含自由文本。排除控制符后转义 TOML 基本字符串中的反斜杠和双引号。
	comment="$(printf '%s\n' "${1#"$url"}" | sed -n '/^  *#/ { s/^  *# *//; s/ *$//; s/\\/\\\\/g; s/"/\\"/g; p; }')" || return 1
	[ -n "$comment" ] || return 1
	printf '[[port_forward]]\nproto = "%s"\nbind_addr = "%s"\ndst_addr = "%s"\ncomment = "%s"\n' \
		"$proto" "$bind" "$dst" "$comment"
}

# config_list_foreach 不传递回调退出状态，记录任意一行的解析或写入失败。
write_overlay_item() {
	"$2" "$1" || invalid=1
}

write_cli_overlay() {
	local zone invalid=0
	if [ "$use_dns_records" = 1 ]; then
		config_get zone "$SECTION" tld_dns_zone et.net.
		valid_dns_name "$zone" zone || return 1
		printf '[[dns.zone]]\norigin = "%s"\n' "$zone" || return 1
		config_list_foreach "$SECTION" dns_records write_overlay_item write_dns_record
	fi
	if [ "$use_port_comments" = 1 ]; then
		config_list_foreach "$SECTION" port_forward write_overlay_item write_port_forward
	fi
	[ "$invalid" = 0 ]
}

# shellcheck disable=SC2154
install_cli_overlay() {
	local temp conflict=0
	config_list_foreach "$SECTION" extra_args check_overlay_arg
	if [ "$conflict" = 1 ]; then
		logger -t easytier "Static DNS records or port forwarding comments conflict with config file options in extra_args"
		return 1
	fi
	# mktemp 在同一目录以 0600 创建。校验完成后才原子替换，保留文件供 procd 重启实例。
	if [ ! -d "$CLI_OVERLAY" ] && temp="$(mktemp "$CLI_OVERLAY.XXXXXX")"; then
		if write_cli_overlay >"$temp" && [ -s "$temp" ] &&
			timeout 5 "$easytierbin" --check-config --config-file "$temp" --disable-env-parsing >/dev/null 2>&1 &&
			mv -f "$temp" "$CLI_OVERLAY"; then
			return 0
		fi
		rm -f "$temp"
	fi
	logger -t easytier "Failed to prepare static DNS records or port forwarding comments"
	return 1
}
