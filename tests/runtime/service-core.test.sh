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
	local -a config=(--config-file "$ROOT/luci-app-easytier/root/etc/easytier/config.toml")
	[[ "${COMMAND_ARGS[1]-}" != -c ]] || config=()
	env "${ENV_ARGS[@]}" "$EASYTIER_TEST_CORE" --check-config "${config[@]}" "${COMMAND_ARGS[@]:1}" >"$TMP/core-check.log" 2>&1 || {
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
	# Core 2.7.2 still accepts --tld-dns-zone but hides it from --help.
	CONFIG_VALUES[main.accept_dns]=1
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
	assert_option_values --accept-dns true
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

# Legacy DHCP and hidden options never require a version probe or change existing arguments.
assert_version_probes ''
(
	CONFIG_VALUES[main.ip_dhcp]=1
	CONFIG_VALUES[main.ipaddr]=10.3.0.8
	CONFIG_VALUES[main.dhcpv6_cidr]=invalid
	CONFIG_VALUES[main.enable_udp_fec_kcp]=1
	CONFIG_VALUES[main.enable_udp_fec_quic]=1
	CONFIG_VALUES[main.derp_map]=invalid
	LIST_VALUES[main.derp_peers]=invalid
	run_core
	assert_args easytier_core "legacy DHCP" "$TMP/easytier-core" --network-name 'mesh network' \
		--network-secret 'secret with spaces' -i 10.3.0.8 -d -p 'peer with spaces' -p second-peer \
		--hostname 'router name' --multi-thread false --bind-device false --console-log-level off
	CONFIG_VALUES[main.ip_dhcp]=0
	CONFIG_VALUES[main.dhcp_cidr]=invalid
	run_core
	assert_option_values -d
	CONFIG_VALUES[main.derp_enabled]=1
	CONFIG_VALUES[main.dhcpv6]=1
	for mode in config web; do
		CONFIG_VALUES[main.etcmd]="$mode"
		run_core
		assert_option_values --dhcpv6
		assert_option_values --secure-mode
	done
	assert_version_probes ''
)

# The overlay is isolated from the user's TOML, and only annotated rules move off argv.
(
	plain='tcp://127.0.0.1:8080/10.1.0.2:80'
	annotated='udp://[::1]:5050/[fd42::1]:5555'
	LIST_VALUES=([main.port_forward]="$plain" [main.dns_records]=$'nas   A 10.1.0.2\nnas AAAA fd42::1\n_files CNAME nas\n@ A 10.1.0.3')
	run_core
	assert_version_probes ''
	assert_option_values --port-forward "$plain"
	[[ ! -e "$CLI_OVERLAY" && ! -e "$TMP/checked-overlay" ]] || fail "Hidden DNS settings triggered file generation"

	CONFIG_VALUES[main.accept_dns]=1
	CONFIG_VALUES[main.instance_name]='router one'
	CONFIG_VALUES[main.listenermode]=OFF
	CONFIG_VALUES[main.comp]=lzo
	# These characters must reach the TOML literally.
	# shellcheck disable=SC2016
	LIST_VALUES[main.port_forward]+=$'\n'"$annotated"'  #   服务 "A" \ ${PRIVATE} $(false) #2   '
	LIST_VALUES[main.extra_args]=$'--disable-env-parsing\n--disable-env-parsing\n--mtu\n1360'
	run_core
	assert_version_probes easytier-core
	assert_args easytier_core "Core with an overlay" "$TMP/easytier-core" -c "$CLI_OVERLAY" --disable-env-parsing \
		--network-name 'mesh network' --network-secret 'secret with spaces' --port-forward "$plain" \
		--no-listener --hostname 'router name' -m 'router one' --multi-thread false --accept-dns true --compression lzo \
		--bind-device false --mtu 1360 --console-log-level off
	[[ "${PROCD_FILES[*]}" == "$CLI_OVERLAY" && "$(stat -c %a "$CLI_OVERLAY")" == 600 ]] || fail "Missing private tracked overlay"
	cmp "$CLI_OVERLAY" "$TMP/checked-overlay" || fail "Core did not validate the installed overlay"
	cmp "$CLI_OVERLAY" - <<'EOF' || fail "Unexpected CLI overlay content"
[[dns.zone]]
origin = "et.net."
[[dns.zone.records]]
name = "nas"
type = "A"
value = "10.1.0.2"
[[dns.zone.records]]
name = "nas"
type = "AAAA"
value = "fd42::1"
[[dns.zone.records]]
name = "_files"
type = "CNAME"
value = "nas"
[[dns.zone.records]]
name = "@"
type = "A"
value = "10.1.0.3"
[[port_forward]]
proto = "udp"
bind_addr = "[::1]:5050"
dst_addr = "[fd42::1]:5555"
comment = "服务 \"A\" \\ ${PRIVATE} $(false) #2"
EOF
	unset 'CONFIG_VALUES[main.comp]' 'LIST_VALUES[main.extra_args]'
	CONFIG_VALUES[main.tld_dns_zone]=mesh.example.
	LIST_VALUES[main.dns_records]=$'alias CNAME host.example.\nother CNAME @'
	export TEST_BINARY_VERSION='easytier-core 2.7.1'
	run_core
	assert_version_probes easytier-core
	assert_option_values -c "$CLI_OVERLAY"
	assert_option_values --port-forward "$plain" "$annotated"
	assert_option_values --tld-dns-zone mesh.example.
	grep -Fxq 'origin = "mesh.example."' "$CLI_OVERLAY" || fail "Missing custom DNS zone"
	[[ "$(cat "$CLI_OVERLAY")" != *port_forward* && "${LOG_MESSAGES[*]}" == *'port forwarding comments'* ]] ||
		fail "Core 2.7.1 should omit comments only"
	for TEST_BINARY_VERSION in 'easytier-core 2.7.0' unknown; do
		run_core
		assert_version_probes easytier-core
		assert_option_values -c
		assert_option_values --disable-env-parsing
		assert_option_values --port-forward "$plain" "$annotated"
		[[ ! -e "$CLI_OVERLAY" && "${#PROCD_FILES[@]}" == 0 && "${LOG_MESSAGES[*]}" == *'static DNS records'* ]] ||
			fail "Core downgrade retained the overlay or missed the DNS warning"
	done
	unset TEST_BINARY_VERSION
	CONFIG_VALUES[main.accept_dns]=0
	run_core
	assert_version_probes easytier-core
	assert_option_values --port-forward "$plain"
	[[ "$(cat "$CLI_OVERLAY")" == '[[port_forward]]'* ]] || fail "Disabled DNS leaked records or a comment was lost"
	CONFIG_VALUES[main.accept_dns]=1
	if [[ -n "${EASYTIER_TEST_CORE:-}" ]]; then
		CONFIG_VALUES[main.easytierbin]="$EASYTIER_TEST_CORE"
		run_core
		check_real_core_arguments
		if version_at_least "$(service_version "$EASYTIER_TEST_CORE" easytier-core)" 2.7.1; then
			LIST_VALUES[main.dns_records]=$'web A 10.0.0.1\nweb CNAME nas'
			assert_core_rejected "Conflicting resource records"
		fi
	fi
)

# Unsupported features are omitted for this start only. Returning to a newer Core restores them.
(
	LIST_VALUES=([main.stun_servers_v6]=$'[2001:db8::1]:3478\nstun.example.org:3478')
	CONFIG_VALUES[main.ip_dhcp]=1
	CONFIG_VALUES[main.dhcp_cidr]=10.2.0.0/24
	CONFIG_VALUES[main.dhcpv6]=1
	CONFIG_VALUES[main.dhcpv6_cidr]=fd42::/64
	CONFIG_VALUES[main.comp]=lzo
	CONFIG_VALUES[main.enable_udp_fec]=1
	CONFIG_VALUES[main.enable_udp_fec_kcp]=1
	CONFIG_VALUES[main.enable_udp_fec_quic]=1
	export TEST_BINARY_VERSION='easytier-core 2.7.0-8b7f1f01'
	run_core
	assert_version_probes easytier-core
	assert_args easytier_core "Core 2.7.0" "$TMP/easytier-core" --network-name 'mesh network' \
		--network-secret 'secret with spaces' -d --hostname 'router name' --multi-thread false \
		--stun-servers-v6 '[2001:db8::1]:3478' --stun-servers-v6 stun.example.org:3478 \
		--bind-device false --console-log-level off
	[[ "${LOG_MESSAGES[*]}" == *2.7.1* ]] || fail "Downgrade did not warn about skipped options"
	for TEST_BINARY_VERSION in 'easytier-core 2.6.10' unknown 'easytier-web 2.7.2'; do
		run_core
		assert_version_probes easytier-core
		assert_option_values --stun-servers-v6
		assert_option_values --dhcpv6
		assert_option_values --compression
	done
	[[ ! -e "$TMP/checked-cidrs" ]] || fail "An older Core received a CIDR check"
	for TEST_BINARY_VERSION in 'easytier-core 2.7.1-0d9c52b1-20261115' v2.10.0; do
		run_core
		assert_version_probes easytier-core
		[[ "$(cat "$TMP/checked-cidrs")" == $'-d\n10.2.0.0/24\n--dhcpv6\nfd42::/64' ]] || fail "CIDR preflight used the wrong arguments"
		assert_args easytier_core "Core 2.7.1+" "$TMP/easytier-core" --network-name 'mesh network' \
			--network-secret 'secret with spaces' -d 10.2.0.0/24 --dhcpv6 fd42::/64 --hostname 'router name' \
			--multi-thread false --compression lzo --enable-udp-fec --enable-udp-fec-kcp --enable-udp-fec-quic \
			--stun-servers-v6 '[2001:db8::1]:3478' --stun-servers-v6 stun.example.org:3478 \
			--bind-device false --console-log-level off
	done
	if [[ -n "${EASYTIER_TEST_CORE:-}" ]]; then
		CONFIG_VALUES[main.easytierbin]="$EASYTIER_TEST_CORE"
		run_core
		check_real_core_arguments
		if version_at_least "$(service_version "$EASYTIER_TEST_CORE" easytier-core)" 2.7.1; then
			CONFIG_VALUES[main.dhcp_cidr]='10.1.0.1/24'
			assert_core_rejected "IPv4 DHCP host bits"
			CONFIG_VALUES[main.dhcp_cidr]=''
			CONFIG_VALUES[main.dhcpv6_cidr]='fd12::1/64'
			assert_core_rejected "DHCPv6 host bits"
		fi
	fi
)

(
	CONFIG_VALUES[main.ip_dhcp]=1
	for value in 'not a subnet' '--help' 'false' '10.10.0.0/24 --help'; do
		CONFIG_VALUES[main.dhcp_cidr]="$value"
		assert_core_rejected "Invalid DHCP CIDR"
	done
	CONFIG_VALUES[main.dhcp_cidr]=10.10.0.0/31
	TEST_CIDR_EXIT=2 assert_core_rejected "Rejected DHCP subnet"
	CONFIG_VALUES[main.dhcp_cidr]=10.10.0.0/30
	CONFIG_VALUES[main.ipaddr]=10.10.0.1
	assert_core_rejected "Static IPv4 and an initial DHCP CIDR"
	unset 'CONFIG_VALUES[main.ipaddr]'
	CONFIG_VALUES[main.dhcpv6]=1
	run_core
	assert_option_values -d 10.10.0.0/30
	[[ " ${COMMAND_ARGS[*]} " == *' --dhcpv6 -p '* ]] || fail "Default DHCPv6 must use a bare flag"
	CONFIG_VALUES[main.ip6addr]=fd42::1
	assert_core_rejected "Static IPv6 and DHCPv6"
	unset 'CONFIG_VALUES[main.ip6addr]'
	for value in 'true' '--dhcpv6' 'fe80::/64 -p' '192.0.2.0/24'; do
		CONFIG_VALUES[main.dhcpv6_cidr]="$value"
		assert_core_rejected "Invalid DHCPv6 CIDR"
	done
	CONFIG_VALUES[main.dhcpv6_cidr]=fd00::/127
	TEST_CIDR_EXIT=2 assert_core_rejected "Rejected DHCPv6 subnet"
	CONFIG_VALUES[main.dhcpv6_cidr]=2001:db8::/126
	run_core
	assert_option_values --dhcpv6 2001:db8::/126
	LIST_VALUES[main.stun_servers_v6]=$'2001:db8::1:3478\nvalid.example.org:3478'
	assert_core_rejected "Unbracketed IPv6 STUN address"
)

# Failure or leaving CLI mode cleans up only the plugin's runtime file.
(
	CONFIG_VALUES[main.accept_dns]=1
	LIST_VALUES=([main.dns_records]='nas A 10.0.0.8')
	for mode in config web; do
		CONFIG_VALUES[main.etcmd]=etcmd
		run_core
		[[ -e "$CLI_OVERLAY" ]] || fail "DNS-only overlay was not installed"
		CONFIG_VALUES[main.etcmd]="$mode"
		run_core
		[[ ! -e "$CLI_OVERLAY" && "${#PROCD_FILES[@]}" == 0 ]] || fail "Overlay leaked into $mode mode"
	done
	CONFIG_VALUES[main.etcmd]=etcmd
	run_core
	stop_service
	[[ ! -e "$CLI_OVERLAY" ]] || fail "Stopping Core retained the overlay"
	run_core
	CONFIG_VALUES[main.enabled]=0
	run_core
	[[ ! -e "$CLI_OVERLAY" ]] || fail "Disabling Core retained the overlay"
	CONFIG_VALUES[main.enabled]=1
	run_core
	CONFIG_VALUES[main.accept_dns]=0
	run_core
	[[ ! -e "$CLI_OVERLAY" ]] || fail "Disabling DNS retained the overlay"
	CONFIG_VALUES[main.accept_dns]=1
	run_core
	TEST_OVERLAY_EXIT=1 assert_core_rejected "Core rejected generated TOML"
	[[ ! -e "$CLI_OVERLAY" && "$(cat "$CONFIG_FILE")" == '[network]' ]] || fail "Invalid overlay was retained or changed user TOML"

	for arg in -c -c/path/config.toml '--config-dir=/tmp' '--config-file /tmp/example' --config-file --disable-env-parsing=false; do
		LIST_VALUES[main.extra_args]="$arg"$'\n--no-listener'
		assert_core_rejected "Conflicting extra argument"
	done
	unset 'LIST_VALUES[main.extra_args]'
	for bad in 'invalid..net' 'foo" #invalid' 'bad_zone' 'test..' '.'; do
		CONFIG_VALUES[main.tld_dns_zone]="$bad"
		assert_core_rejected "Invalid DNS zone"
	done
	CONFIG_VALUES[main.tld_dns_zone]=mesh
	for bad in 'web CNAME bad..name' 'bad. CNAME nas' 'nas a 10.0.0.1' 'nas TXT secret' 'nas A 10.0.0.999' \
		'nas A 10.0.0.8 more' 'web AAAA [fd42::1]' 'x CNAME "private"' $'x\tA 1.2.3.4' '   '; do
		LIST_VALUES[main.dns_records]="$bad"$'\nnas A 10.0.0.8'
		assert_core_rejected "Invalid DNS record"
	done
	unset 'LIST_VALUES[main.dns_records]'
	for bad in 'tcp://localhost:80/10.0.0.2:80 # Private' 'udp://[::1]:0/10.0.0.2:80 # Private' \
		'http://127.0.0.1:80/10.0.0.2:80 # Private' 'tcp://[::1]:80/10.0.0.2:65536 # Private' \
		'tcp://127.0.0.1:80/[::1]:80 #    ' 'tcp://127.0.0.1:80/[::1]:80 x #Private' \
		$'tcp://127.0.0.1:80/[::1]:80 #Private\r' 'tcp://127.0.0.1:80/10.1.1.1:80" #Private'; do
		LIST_VALUES[main.port_forward]="$bad"$'\ntcp://127.0.0.1:81/10.1.0.2:80 #Web'
		assert_core_rejected "Invalid annotated port forwarding rule"
	done
	[[ "${LOG_MESSAGES[*]}" != *Private* && "${LOG_MESSAGES[*]}" != *secret* ]] || fail "Overlay logs included user data"
	if compgen -G "$CLI_OVERLAY*" >/dev/null; then fail "A rejected overlay left temporary files"; fi
)

# DERP never starts with downgraded security, and normal peer/extra arguments stay separate.
(
	CONFIG_VALUES[main.derp_enabled]=1
	LIST_VALUES[main.peeradd]='tcp://peer.example.org:11010'
	LIST_VALUES[main.derp_peers]=$'derp://relay.example.org\nderp://[2001:db8::1]:443'
	LIST_VALUES[main.extra_args]=$'--mtu\n1360'
	run_core
	assert_args easytier_core "DERP peers" "$TMP/easytier-core" --network-name 'mesh network' \
		--network-secret 'secret with spaces' -p tcp://peer.example.org:11010 \
		-p derp://relay.example.org -p 'derp://[2001:db8::1]:443' --hostname 'router name' \
		--multi-thread false --bind-device false --mtu 1360 --console-log-level off
	if [[ -n "${EASYTIER_TEST_CORE:-}" ]] && version_at_least "$(service_version "$EASYTIER_TEST_CORE" easytier-core)" 2.7.2; then
		check_real_core_arguments
	fi
	unset 'LIST_VALUES[main.derp_peers]'
	assert_core_rejected "Missing DERP source"
	CONFIG_VALUES[main.derp_map]='/etc/easytier/my relay map.json'
	LIST_VALUES[main.extra_args]=$'--secure-mode\ntrue\n--sample\nvalue with spaces'
	run_core
	assert_option_values --secure-mode true
	assert_option_values --derp-map '/etc/easytier/my relay map.json'
	assert_option_values --sample 'value with spaces'
	CONFIG_VALUES[main.derp_map]='https://example.org/relay.json?key=private-token'
	LIST_VALUES[main.extra_args]='--secure-mode=true'
	run_core
	assert_option_values --secure-mode
	assert_option_values --derp-map "${CONFIG_VALUES[main.derp_map]}"
	for arg in '--secure-mode=false' '--secure-mode false' $'--secure-mode\nfalse' \
		'--credential=private-token' '--credential private-token' $'--credential\nprivate-token' \
		'--disable-encryption' '-u' '--disable-encryption=true' '--enable-encryption=false' $'--enable-encryption\nfalse'; do
		LIST_VALUES[main.extra_args]="$arg"
		assert_core_rejected "Unsafe DERP arguments"
	done
	unset 'LIST_VALUES[main.extra_args]'
	CONFIG_VALUES[main.disable_encryption]=1
	assert_core_rejected "DERP without encryption"
	CONFIG_VALUES[main.disable_encryption]=0
	for value in '' '   ' '两字' default EasyTier ' Mesh ' network test VPN; do
		CONFIG_VALUES[main.network_name]="$value"
		assert_core_rejected "Weak DERP network name"
	done
	CONFIG_VALUES[main.network_name]='private-name'
	for value in '' 'private-token' '短密码123' 1234567890123456; do
		CONFIG_VALUES[main.network_secret]="$value"
		assert_core_rejected "Weak DERP network secret"
	done
	CONFIG_VALUES[main.network_secret]='中文示例1234'
	run_core
	for value in 'ftp://example.org/a.json' 'etc/derp.json' 'https://' 'https://user:private-token@example.org' \
		'https://example.org/a#fragment' 'https://example.org/a\b'; do
		CONFIG_VALUES[main.derp_map]="$value"
		assert_core_rejected "Invalid DERP map"
	done
	CONFIG_VALUES[main.derp_map]='http://127.0.0.1:8080/map.json'
	for value in 'derp://' 'tcp://example.org' 'derp://relay/path' 'derp://[::1]:65536' 'derp://127.0.0.256' 'derp://bad host'; do
		LIST_VALUES[main.derp_peers]="$value"$'\nderp://relay.example.org'
		assert_core_rejected "Invalid DERP peer"
	done
	LIST_VALUES[main.derp_peers]='derp://relay.example.org'
	run_core
	assert_option_values --derp-map "${CONFIG_VALUES[main.derp_map]}"
	export TEST_BINARY_VERSION='easytier-core 2.7.1'
	assert_core_rejected "DERP on a downgraded Core"
	export TEST_BINARY_VERSION='easytier-core 2.7.2' TEST_VERSION_EXIT=124
	assert_core_rejected "DERP on an unverified Core"
	[[ "${LOG_MESSAGES[*]}" == *'DERP requires EasyTier Core 2.7.2'* ]] || fail "Missing DERP version warning"
	[[ "${LOG_MESSAGES[*]}" != *private-* && "${LOG_MESSAGES[*]}" != *中文* ]] || fail "DERP log contains sensitive values"
	CONFIG_VALUES[main.derp_enabled]=0
	LIST_VALUES[main.extra_args]=$'--credential\nprivate-token'
	run_core
	assert_option_values --derp-map
	assert_option_values --secure-mode
	assert_option_values -p tcp://peer.example.org:11010
	assert_option_values --credential private-token
)

# Failed TOML validation must not start a managed process.
printf '#!/bin/sh\nexit 1\n' >"$TMP/easytier-core"
CONFIG_VALUES[main.etcmd]=config
assert_core_rejected "Invalid TOML"

echo "Core parameter regression checks passed."
