#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=tests/lib/shell/fixtures.sh
. "$ROOT/tests/lib/shell/fixtures.sh"
# shellcheck source=tests/lib/shell/procd.sh
. "$ROOT/tests/lib/shell/procd.sh"

CONFIG_VALUES[main.web_enabled]=1
CONFIG_VALUES[main.webbin]="$TMP/easytier-web"
load_config

# --gateway-relay-data is a flag; passing a trailing true breaks the real 2.7.0 CLI.
(
	CONFIG_VALUES[main.web_protocol]=tcp
	CONFIG_VALUES[main.web_heartbeat_min_response_ms]=3500
	CONFIG_VALUES[main.web_heartbeat_timeout_ms]=15000
	CONFIG_VALUES[main.web_gateway_peer_url]='tcp://127.0.0.1:11010'
	CONFIG_VALUES[main.web_gateway_relay_data]=1
	start_web
	assert_args easytier_web "Web gateway" "$TMP/easytier-web" -p tcp --heartbeat-min-response-ms 3500 \
		--heartbeat-timeout-ms 15000 --gateway-peer-url tcp://127.0.0.1:11010 --no-web --gateway-relay-data

	if [[ -n "${EASYTIER_TEST_WEB:-}" ]]; then
		"$EASYTIER_TEST_WEB" "${COMMAND_ARGS[@]:1}" --help >"$TMP/web-check.log" 2>&1 || {
			cat "$TMP/web-check.log" >&2
			fail "Generated arguments were rejected by EasyTier Web"
		}
	fi
)

# Keep the Web firewall isolated from Core when rejecting a stale or conflicting UCI setting.
check_blocked_web() {
	UCI_STATE[firewall.easytierzone.input]=REJECT
	set_web_firewall 11010 11211 11212 1 1
	assert_value firewall.easytier_webserver.dest_port 11010
	assert_value firewall.easytier_webapi.dest_port 11211
	assert_value firewall.easytier_webhtml.dest_port 11212
	INSTANCE=
	if [[ "$web_enabled" == 1 ]]; then
		if start_web; then fail "Conflicting Web gateway configuration was accepted"; fi
	else
		start_web || fail "A bad gateway prevented disabling Web"
	fi
	[[ -z "$INSTANCE" ]] || fail "Blocked Web configuration opened a procd instance"
	assert_missing firewall.easytier_webserver
	assert_missing firewall.easytier_webapi
	assert_missing firewall.easytier_webhtml
	assert_value firewall.easytierzone.input REJECT
}

(
	for url in 'tcp://web.example.org:11010' 'https://web.example.org' 'udp://' 'udp:///path' 'udp://bad host'; do
		CONFIG_VALUES[main.web_gateway_peer_url]="$url"
		check_blocked_web
	done
	CONFIG_VALUES[main.web_gateway_peer_url]='UDP://[2001:db8::1]:11010'
	CONFIG_VALUES[main.web_webhook_enabled]=1
	check_blocked_web
	web_enabled=0
	check_blocked_web
)

# Retained Webhook and OIDC settings take effect only when their features are enabled.
CONFIG_VALUES[main.web_gateway_peer_url]='UDP://[2001:db8::1]:11010'
CONFIG_VALUES[main.web_webhook_enabled]=0
CONFIG_VALUES[main.web_internal_auth_token]='internal token'
CONFIG_VALUES[main.web_web_instance_id]='router'
CONFIG_VALUES[main.web_web_instance_api_base_url]='https://web.example.org/api'
CONFIG_VALUES[main.web_oidc_disable_pkce]=1
start_web
assert_option_values -p udp
assert_option_values --gateway-peer-url 'UDP://[2001:db8::1]:11010'
assert_option_values --internal-auth-token
assert_option_values --web-instance-id
assert_option_values --web-instance-api-base-url
assert_option_values --oidc-disable-pkce
CONFIG_VALUES[main.web_gateway_peer_url]=''
CONFIG_VALUES[main.web_webhook_enabled]=1
CONFIG_VALUES[main.web_oidc_enabled]=1
start_web
assert_option_values --gateway-peer-url
assert_option_values --internal-auth-token 'internal token'
assert_option_values --web-instance-id router
assert_option_values --web-instance-api-base-url 'https://web.example.org/api'
[[ " ${COMMAND_ARGS[*]} " == *' --oidc-disable-pkce '* ]] || fail "Enabling OIDC lost the saved PKCE option"

echo "Web console regression checks passed."
