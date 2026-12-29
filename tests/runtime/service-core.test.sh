#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=tests/lib/shell/fixtures.sh
. "$ROOT/tests/lib/shell/fixtures.sh"
# shellcheck source=tests/lib/shell/procd.sh
. "$ROOT/tests/lib/shell/procd.sh"

run_core() {
	load_config
	start_core
}

assert_core_rejected() {
	UCI_STATE[network.EasyTier]=interface
	UCI_STATE[firewall.easytierzone]=zone
	UCI_STATE[firewall.easytier_tcp_udp]=rule
	INSTANCE=
	if run_core; then fail "$1 was accepted"; fi
	[[ -z "$INSTANCE" ]] || fail "$1 opened a procd instance"
	assert_missing network.EasyTier
	assert_missing firewall.easytierzone
	assert_missing firewall.easytier_tcp_udp
}

check_real_core_arguments() {
	[[ -n "${EASYTIER_TEST_CORE:-}" ]] || return 0
	env "${ENV_ARGS[@]}" "$EASYTIER_TEST_CORE" --check-config --config-file "$ROOT/luci-app-easytier/root/etc/easytier/config.toml" "${COMMAND_ARGS[@]:1}" >"$TMP/core-check.log" 2>&1 || {
		cat "$TMP/core-check.log" >&2
		fail "Generated arguments were rejected by EasyTier Core"
	}
}

# The generated machine ID is persisted and then reused on later starts.
printf '%s\n' 'generated-id' >"$TMP/uuid"
[[ "$(get_machine_id "$TMP/machine-id" "$TMP/uuid")" == generated-id ]] || fail "machine ID was not generated"
[[ "$(cat "$TMP/machine-id")" == generated-id ]] || fail "generated machine ID was not persisted"
printf '%s\n' 'changed-uuid' >"$TMP/uuid"
# Test the imported helper before replacing it with the startup fixture below.
# shellcheck disable=SC2218
[[ "$(get_machine_id "$TMP/machine-id" "$TMP/uuid")" == generated-id ]] || fail "persisted machine ID was not reused"

CONFIG_VALUES[main.easytierbin]="$TMP/easytier-core"
CONFIG_VALUES[main.enabled]=1

# Configuration-file mode validates the TOML then passes one config-file argument to procd.
(
	CONFIG_VALUES[main.etcmd]=config
	CONFIG_VALUES[main.log]=info
	run_core || fail "Core rejected valid TOML. Check the --check-config --config-file arguments"
	assert_args easytier_core "configuration-file startup" "$TMP/easytier-core" -c "$CONFIG_FILE" --console-log-level info
)

MOCK_MACHINE_ID='machine id with space'
get_machine_id() { printf '%s' "$MOCK_MACHINE_ID"; }

# Web mode keeps each value, including values with spaces, as an independent process argument.
(
	CONFIG_VALUES[main.etcmd]=web
	CONFIG_VALUES[main.web_config]='https://web console'
	CONFIG_VALUES[main.desvice_name]='router name'
	CONFIG_VALUES[main.log]=debug
	run_core
	assert_args easytier_core "Web startup" "$TMP/easytier-core" --machine-id 'machine id with space' -w 'https://web console' --hostname 'router name' --console-log-level debug

	# Official usernames are expanded at runtime; the saved value remains unchanged.
	MOCK_MACHINE_ID='f9f05421-7c6b-47d6-a67d-4d58d49f51d8'
	CONFIG_VALUES[main.web_config]='my-token'
	run_core
	assert_option_values -w 'udp://config-server.easytier.cn:22020/my-token'
	[[ "${CONFIG_VALUES[main.web_config]}" == my-token ]] || fail "Web username was rewritten"
	check_real_core_arguments
)

# Ordinary startup preserves UCI strings and each list item as separate procd arguments.
CONFIG_VALUES[main.etcmd]=etcmd
# A retained Web account must not add -w or a token to the CLI command.
CONFIG_VALUES[main.web_config]='my-token'
CONFIG_VALUES[main.desvice_name]='router name'
CONFIG_VALUES[main.network_name]='mesh network'
CONFIG_VALUES[main.network_secret]='secret with spaces'
CONFIG_VALUES[main.bind_device]=0
CONFIG_VALUES[main.log]=off
LIST_VALUES[main.peeradd]=$'peer with spaces\nsecond-peer'
run_core
assert_args easytier_core "ordinary startup" "$TMP/easytier-core" --network-name 'mesh network' --network-secret 'secret with spaces' -p 'peer with spaces' -p second-peer --hostname 'router name' --multi-thread false --bind-device false --console-log-level off

# A switch can take no value, a literal true, or an explicit true/false pair.
(
	for key in multi_thread disable_encryption no_tun smoltcp disable_ipv6 latency_first exit_node \
		disable_p2p relay_all kcp_proxy kcp_input proxy_forward accept_dns private_mode quic_proxy \
		quic_input p2p_only disable_tcp disable_udp disable_sym disable_relay_kcp relay_kcp \
		disable_upnp lazy_p2p need_p2p disable_relay_quic relay_quic bind_device; do
		CONFIG_VALUES[main.$key]=1
	done
	CONFIG_VALUES[main.comp]=none
	CONFIG_VALUES[main.encryption_algorithm]=aes-gcm
	CONFIG_VALUES[main.default_protocol]=-
	CONFIG_VALUES[main.relay_network]=1
	LIST_VALUES[main.proxy_network]='10.0.0.0/24'
	LIST_VALUES[main.exit_nodes]='10.0.0.2'
	LIST_VALUES[main.manual_routes]='10.1.0.0/16'
	LIST_VALUES[main.port_forward]='tcp://0.0.0.0:10000/10.1.0.2:22'
	LIST_VALUES[main.extra_args]=$'--sample\nvalue with spaces'
	run_core
	assert_args easytier_core "CLI switches and lists" "$TMP/easytier-core" \
		--network-name 'mesh network' --network-secret 'secret with spaces' -p 'peer with spaces' \
		-p second-peer -n 10.0.0.0/24 --exit-nodes 10.0.0.2 --manual-routes 10.1.0.0/16 \
		--relay-network-whitelist --port-forward tcp://0.0.0.0:10000/10.1.0.2:22 --hostname 'router name' \
		--multi-thread true -u --no-tun --use-smoltcp --disable-ipv6 --latency-first --enable-exit-node \
		--disable-p2p --relay-all-peer-rpc --enable-kcp-proxy --disable-kcp-input --proxy-forward-by-system \
		--accept-dns true --private-mode true --enable-quic-proxy --disable-quic-input --p2p-only \
		--disable-tcp-hole-punching --disable-udp-hole-punching --disable-sym-hole-punching \
		--disable-relay-kcp true --enable-relay-foreign-network-kcp true --disable-upnp --lazy-p2p \
		--need-p2p --disable-relay-quic true --enable-relay-foreign-network-quic true \
		--bind-device true --sample 'value with spaces' --console-log-level off
	UCI_STATE['easytier.@easytier[0].whitelist']='mesh one mesh two'
	LIST_VALUES[main.whitelist]=$'mesh one\nmesh two'
	run_core
	assert_option_values --relay-network-whitelist 'mesh one' 'mesh two'
)

# Keep the saved CLI options while exercising the real network and firewall helpers.
(
	CONFIG_VALUES[main.tunname]=mesh0
	CONFIG_VALUES[main.ipaddr]=10.12.0.7
	CONFIG_VALUES[main.tcp_port]=11010
	CONFIG_VALUES[main.udp_port]=11011
	CONFIG_VALUES[main.ws_port]=11012
	CONFIG_VALUES[main.wss_port]=11013
	CONFIG_VALUES[main.wg_port]=11014
	CONFIG_VALUES[main.quic_port]=11015
	LIST_VALUES[main.mapped_listeners]='tcp://example.com:11010'
	rules=(tcp_udp udp ws wss wg quic)

	assert_no_listeners() {
		assert_option_values -l
		assert_option_values --mapped-listeners
		local rule
		for rule in "${rules[@]}"; do
			assert_missing "firewall.easytier_$rule"
		done
	}

	for mode in ON OFF ON; do
		CONFIG_VALUES[main.listenermode]="$mode"
		run_core
		assert_value network.EasyTier.device mesh0
		assert_value network.EasyTier.ipaddr 10.12.0.7
		assert_value firewall.easytierzone.input REJECT
		if [[ "$mode" == ON ]]; then
			assert_option_values --no-listener
			assert_option_values -l tcp:11010 udp:11010 udp:11011 ws:11012 wss:11013 wg:11014 quic:11015
			assert_option_values --mapped-listeners tcp://example.com:11010
			for index in "${!rules[@]}"; do
				assert_value "firewall.easytier_${rules[$index]}.dest_port" "$((11010 + index))"
			done
		else
			[[ " ${COMMAND_ARGS[*]} " == *' --no-listener '* ]] || fail "Disabled listeners lacked --no-listener"
			assert_no_listeners
		fi
	done

	for mode in config web; do
		CONFIG_VALUES[main.etcmd]="$mode"
		run_core
		assert_no_listeners
		assert_option_values --no-listener
		assert_option_values --dev-name
		assert_option_values -i
		assert_value network.EasyTier.device tun0
		assert_value network.EasyTier.proto none
		assert_missing network.EasyTier.ipaddr
		assert_missing network.EasyTier.netmask
	done

	# Returning to CLI restores the interface and coalesces duplicate UDP ports.
	CONFIG_VALUES[main.etcmd]=etcmd
	CONFIG_VALUES[main.udp_port]=11010
	run_core
	assert_option_values --dev-name mesh0
	assert_option_values -i 10.12.0.7
	assert_option_values -l tcp:11010 udp:11010 ws:11012 wss:11013 wg:11014 quic:11015
	assert_missing firewall.easytier_udp
	assert_value firewall.easytier_tcp_udp.dest_port 11010

	CONFIG_VALUES[main.auto_config_firewall]=0
	run_core
	assert_value network.EasyTier.device mesh0
	assert_missing firewall.easytierzone
	assert_missing firewall.easytier_tcp_udp
	CONFIG_VALUES[main.auto_config_firewall]=1
	CONFIG_VALUES[main.auto_config_interface]=0
	run_core
	assert_missing network.EasyTier
	assert_value firewall.easytier_tcp_udp.dest_port 11010
)

# New list entries stay separate, and the portal key is present only in the environment.
(
	LIST_VALUES=()
	CONFIG_VALUES[main.vpn_portal]='wg://127.0.0.1:51820'
	CONFIG_VALUES[main.vpn_portal_private_key]='AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='
	LIST_VALUES[main.vpn_portal_clients]=$'alice=10.14.14.1/24\nbob=10.14.14.2/24'
	LIST_VALUES[main.stun_servers]=$'stun.example.com:3478\nstun2.example.com:3478'
	LIST_VALUES[main.tcp_stun_servers]=$'stun.example.com:3478\nstun2.example.com:3478'
	CONFIG_VALUES[main.multi_thread]=1
	CONFIG_VALUES[main.disable_upnp]=1
	CONFIG_VALUES[main.lazy_p2p]=1
	CONFIG_VALUES[main.need_p2p]=1
	CONFIG_VALUES[main.disable_relay_quic]=1
	CONFIG_VALUES[main.relay_quic]=1
	CONFIG_VALUES[main.tld_dns_zone]='mesh.example.'
	CONFIG_VALUES[main.instance_recv_bps_limit]=1024
	CONFIG_VALUES[main.socket_mark]=42
	run_core
	assert_option_values --vpn-portal 'wg://127.0.0.1:51820'
	assert_option_values --vpn-portal-client 'alice=10.14.14.1/24' 'bob=10.14.14.2/24'
	assert_option_values --stun-servers 'stun.example.com:3478' 'stun2.example.com:3478'
	assert_option_values --tcp-stun-servers 'stun.example.com:3478' 'stun2.example.com:3478'
	assert_option_values --multi-thread true
	assert_option_values --instance-recv-bps-limit 1024
	assert_option_values --socket-mark 42
	assert_option_values --tld-dns-zone 'mesh.example.'
	[[ " ${ENV_ARGS[*]} " == *' ET_VPN_PORTAL_PRIVATE_KEY=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA= '* ]] || fail "Portal key was not passed through the environment"
	[[ " ${COMMAND_ARGS[*]} " != *'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='* ]] || fail "Portal key leaked into command arguments"
	check_real_core_arguments

	# Legacy or incomplete portals reject startup and clean up previously managed rules.
	for invalid_portal in 'wg://127.0.0.1:51820/10.14.14.0/24' 'wg://127.0.0.1:70000'; do
		CONFIG_VALUES[main.vpn_portal]="$invalid_portal"
		assert_core_rejected "Invalid portal"
		[[ "${CONFIG_VALUES[main.vpn_portal]}" == "$invalid_portal" ]] || fail "Legacy portal was rewritten"
	done
	CONFIG_VALUES[main.vpn_portal]='wg://127.0.0.1:51820'
	CONFIG_VALUES[main.vpn_portal_private_key]=''
	assert_core_rejected "Portal without a private key"
	[[ " ${LOG_MESSAGES[*]} " != *'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='* ]] || fail "Portal key leaked into logs"
)

# Failed TOML validation must not start a managed process.
printf '#!/bin/sh\nexit 1\n' >"$TMP/easytier-core"
CONFIG_VALUES[main.etcmd]=config
assert_core_rejected "Invalid TOML"

echo "Core parameter regression checks passed."
