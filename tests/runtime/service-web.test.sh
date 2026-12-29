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

check_real_web_arguments() {
	[[ -n "${EASYTIER_TEST_WEB:-}" ]] || return 0
	"$EASYTIER_TEST_WEB" "${COMMAND_ARGS[@]:1}" --help >"$TMP/web-check.log" 2>&1 || {
		cat "$TMP/web-check.log" >&2
		fail "Generated arguments were rejected by EasyTier Web"
	}
}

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

	assert_version_probes ''
	check_real_web_arguments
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
		if start_web; then fail "Invalid Web configuration was accepted"; fi
	else
		start_web || fail "A bad gateway prevented disabling Web"
	fi
	[[ -z "$INSTANCE" ]] || fail "Blocked Web configuration opened a procd instance"
	assert_missing firewall.easytier_webserver
	assert_missing firewall.easytier_webapi
	assert_missing firewall.easytier_webhtml
	assert_value firewall.easytierzone.input REJECT
}

# The enrollment address is advertised externally. It does not replace any listen or API setting.
(
	CONFIG_VALUES[main.web_protocol]=udp
	CONFIG_VALUES[main.web_port]=22020
	CONFIG_VALUES[main.web_api_host]=https://api.example.org
	CONFIG_VALUES[main.web_fw_web]=1
	for host in relay.example.org 192.0.2.42:1 '[2001:db8::1]:65535' udp://example.org \
		'tcp://[::1]' ws://example.org:8080 wss://example.org:443; do
		CONFIG_VALUES[main.web_config_server_host]="$host"
		start_web
		assert_version_probes easytier-web
		assert_args easytier_web "Web enrollment" "$TMP/easytier-web" -p udp -c 22020 \
			--config-server-host "$host" --api-host https://api.example.org --no-web
		assert_value firewall.easytier_webserver.dest_port 22020
	done
	for host in 'https://example.org' 'udp://user:private-token@example.org' 'ws://[::1]:65536' \
		'host/path' 'host#fragment' 'host?query' 'bad host' '[123:::4]' '::1' 'invalid-'; do
		CONFIG_VALUES[main.web_config_server_host]="$host"
		check_blocked_web
		assert_version_probes easytier-web
	done
	web_enabled=0
	check_blocked_web
	assert_version_probes ''
	web_enabled=1
	CONFIG_VALUES[main.web_config_server_host]='wss://example.org:443'
	# Both 2.7.2 options use the same Web version probe. Downgrading leaves OIDC enabled.
	CONFIG_VALUES[main.web_oidc_enabled]=1
	CONFIG_VALUES[main.web_oidc_client_id]='local-client'
	CONFIG_VALUES[main.web_oidc_extra_audiences]='project-id,other-client'
	export TEST_BINARY_VERSION
	for TEST_BINARY_VERSION in 'easytier-web 2.7.1-0d9c52b1-20261115' 'easytier-core 2.7.2' unknown; do
		start_web
		assert_version_probes easytier-web
		assert_option_values --config-server-host
		assert_option_values --oidc-extra-audiences
		assert_option_values --oidc-client-id local-client
		assert_value firewall.easytier_webserver.dest_port 22020
	done
	[[ "${LOG_MESSAGES[*]}" == *'EasyTier Web 2.7.2'* ]] || fail "No Web downgrade warning"
	[[ "${LOG_MESSAGES[*]}" == *'Ignoring OIDC extra audiences'* ]] || fail "No OIDC downgrade warning"
	[[ "${LOG_MESSAGES[*]}" != *private-token* ]] || fail "Web logs disclosed an invalid host"
	TEST_BINARY_VERSION='easytier-web-embed v2.7.2'
	start_web
	assert_version_probes easytier-web
	assert_option_values --config-server-host wss://example.org:443
	assert_option_values --oidc-extra-audiences project-id,other-client
	if [[ -n "${EASYTIER_TEST_WEB:-}" ]]; then
		CONFIG_VALUES[main.webbin]="$EASYTIER_TEST_WEB"
		load_config
		start_web
		check_real_web_arguments
	fi
)

# Web compares each trusted audience literally. OIDC off must skip both validation and probing.
(
	CONFIG_VALUES[main.web_oidc_enabled]=1
	start_web
	assert_version_probes ''
	assert_option_values --oidc-extra-audiences
	for value in ',project' 'project,' 'a,,b' ' ' ' a' 'b ' 'a ,b' 'a, b' $'x\ty' '--help' 'private-id,'; do
		CONFIG_VALUES[main.web_oidc_extra_audiences]="$value"
		check_blocked_web
		assert_version_probes easytier-web
	done
	[[ "${LOG_MESSAGES[*]}" != *private-id* ]] || fail "Web logs disclosed an invalid audience"
	CONFIG_VALUES[main.web_oidc_enabled]=0
	start_web
	assert_version_probes ''
	assert_option_values --oidc-extra-audiences
	CONFIG_VALUES[main.web_oidc_extra_audiences]='Project A,https://id.example.org/api,urn:example:app'
	CONFIG_VALUES[main.web_oidc_enabled]=1
	start_web
	assert_version_probes easytier-web
	assert_args easytier_web "Web OIDC audiences" "$TMP/easytier-web" --no-web \
		--oidc-extra-audiences 'Project A,https://id.example.org/api,urn:example:app'
)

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
