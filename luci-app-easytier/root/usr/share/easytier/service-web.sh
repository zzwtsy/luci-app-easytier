#!/bin/sh

# 自建 Web 控制台是独立的 procd 实例，与 Core 的 Web 配置模式分开处理。
check_web_gateway() {
	local protocol="$1" url="$2" webhook_enabled="$3"
	if [ "$webhook_enabled" = 1 ]; then
		logger -t easytier "Disable Webhook or clear the Gateway Peer URL"
		return 1
	fi
	case "$url" in
		*[[:space:]]*) ;;
		[Uu][Dd][Pp]://[!/?#]*) [ "$protocol" = udp ] && return 0 ;;
		[Tt][Cc][Pp]://[!/?#]*) [ "$protocol" = tcp ] && return 0 ;;
	esac
	logger -t easytier "Gateway Peer URL must match the Web service protocol (udp:// or tcp://)"
	return 1
}

valid_web_audiences() {
	# 在两端补上分隔符，统一检查首尾及中间的空项和空白。首个参数不能以 - 开头。
	case ",$1," in
		,-*|*,,*|*,[[:space:]]*|*[[:space:]],*|*[[:cntrl:]]*) return 1 ;;
	esac
	return 0
}

append_web_access() {
	local webhook_enabled="$1" oidc_enabled="$2" audiences="$3"
	append_uci_flag web_disable_registration --disable-registration
	append_uci_flag web_allow_auto_create_user --allow-auto-create-user
	append_uci_flag web_gateway_relay_data --gateway-relay-data

	if [ "$oidc_enabled" = 1 ]; then
		append_uci_flag web_oidc_disable_pkce --oidc-disable-pkce
		append_uci_value web_oidc_issuer_url --oidc-issuer-url
		append_uci_value web_oidc_client_id --oidc-client-id
		append_uci_value web_oidc_client_secret --oidc-client-secret
		append_uci_value web_oidc_redirect_url --oidc-redirect-url
		append_uci_value web_oidc_username_claim --oidc-username-claim
		append_uci_value web_oidc_scopes --oidc-scopes
		append_value --oidc-extra-audiences "$audiences"
		append_uci_value web_oidc_frontend_base_url --oidc-frontend-base-url
	fi
	if [ "$webhook_enabled" = 1 ]; then
		append_uci_value web_webhook_url --webhook-url
		append_uci_value web_webhook_secret --webhook-secret
		append_uci_value web_internal_auth_token --internal-auth-token
		append_uci_value web_web_instance_id --web-instance-id
		append_uci_value web_web_instance_api_base_url --web-instance-api-base-url
	fi
}

# load_config assigns these service globals through OpenWrt's config_get callbacks.
# shellcheck disable=SC2154
start_web() {
	[ "$web_enabled" = 1 ] || {
		cleanup_web_firewall
		return 0
	}
	[ -x "$webbin" ] || {
		logger -t easytier "EasyTier Web is enabled but $webbin is not installed or executable"
		cleanup_web_firewall
		return 1
	}

	local tz protocol gateway_url webhook_enabled config_host version requirement oidc_enabled audiences=""
	config_get protocol "$SECTION" web_protocol
	config_get gateway_url "$SECTION" web_gateway_peer_url
	config_get webhook_enabled "$SECTION" web_webhook_enabled 0
	if [ -n "$gateway_url" ]; then
		protocol="${protocol:-udp}"
		check_web_gateway "$protocol" "$gateway_url" "$webhook_enabled" || {
			cleanup_web_firewall
			return 1
		}
	fi
	# 关闭 OIDC 时忽略保留的受众配置。两个新版选项共用一次 Web 版本探测。
	config_get oidc_enabled "$SECTION" web_oidc_enabled 0
	if [ "$oidc_enabled" = 1 ]; then
		config_get audiences "$SECTION" web_oidc_extra_audiences
	fi
	config_get config_host "$SECTION" web_config_server_host
	if [ -n "$config_host" ] || [ -n "$audiences" ]; then
		version="$(service_version "$webbin" easytier-web)"
		if ! version_at_least "$version" 2.7.2; then
			requirement="EasyTier Web 2.7.2 or newer required (installed: ${version:-unknown})"
			[ -z "$config_host" ] || logger -t easytier "Ignoring config server host: $requirement"
			[ -z "$audiences" ] || logger -t easytier "Ignoring OIDC extra audiences: $requirement"
			config_host=""
			audiences=""
		fi
	fi
	if [ -n "$config_host" ] && ! valid_service_host web "$config_host"; then
		logger -t easytier "Invalid Web config server host or protocol"
		cleanup_web_firewall
		return 1
	fi
	if [ -n "$audiences" ] && ! valid_web_audiences "$audiences"; then
		logger -t easytier "Invalid Web OIDC extra audiences"
		cleanup_web_firewall
		return 1
	fi

	# 启动参数和 WAN 放行规则共用同一组端口。
	local web_port api_port html_port fw_web fw_api
	config_get web_port "$SECTION" web_port
	config_get api_port "$SECTION" web_api_port
	config_get html_port "$SECTION" web_html_port
	config_get fw_web "$SECTION" web_fw_web 0
	config_get fw_api "$SECTION" web_fw_api 0

	tz="$(cat /etc/TZ 2>/dev/null || cat /var/etc/TZ 2>/dev/null || true)"
	procd_open_instance easytier_web
	[ -z "$tz" ] || procd_set_param env "TZ=$tz"
	procd_set_param command "$webbin"
	append_uci_value web_db_path -d
	append_value -p "$protocol"
	append_value -c "$web_port"
	append_value --config-server-host "$config_host"
	append_value -a "$api_port"
	append_uci_value web_api_host --api-host
	append_uci_value web_geoip_db --geoip-db
	append_uci_value web_heartbeat_min_response_ms --heartbeat-min-response-ms
	append_uci_value web_heartbeat_timeout_ms --heartbeat-timeout-ms
	append_value --gateway-peer-url "$gateway_url"
	if [ -z "$html_port" ]; then
		procd_append_param command --no-web
	else
		procd_append_param command -l "$html_port"
	fi
	append_uci_value web_api_addr --api-server-addr 0.0.0.0
	append_uci_value web_html_addr --web-server-addr 0.0.0.0
	append_web_access "$webhook_enabled" "$oidc_enabled" "$audiences"
	append_uci_value web_weblog --console-log-level off
	procd_set_param stdout 1
	procd_set_param stderr 1
	procd_set_param respawn 3600 5 5
	procd_close_instance

	set_web_firewall "$web_port" "$api_port" "$html_port" "$fw_web" "$fw_api"
}
