#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=tests/lib/shell/fixtures.sh
. "$ROOT/tests/lib/shell/fixtures.sh"
# shellcheck source=tests/lib/shell/uci.sh
. "$ROOT/tests/lib/shell/uci.sh"

# shellcheck source=luci-app-easytier/root/usr/share/easytier/firewall.sh
. "$ROOT/luci-app-easytier/root/usr/share/easytier/firewall.sh"

# A new installation defaults to rejecting traffic addressed to the router.
grep -Eq "option allow_router_input '0'" "$ROOT/luci-app-easytier/root/etc/config/easytier" ||
	fail "UCI default does not deny router input"
setup_firewall_zone
assert_value firewall.easytierzone.input REJECT
setup_firewall_zone 1
assert_value firewall.easytierzone.input ACCEPT

# Each forwarding choice creates only its own source-to-destination rule.
setup_forwarding_rules 'etfwlan etfwwan lanfwet wanfwet'
assert_value firewall.easytierfwlan.src EasyTier
assert_value firewall.easytierfwlan.dest lan
assert_value firewall.easytierfwwan.src EasyTier
assert_value firewall.easytierfwwan.dest wan
assert_value firewall.lanfweasytier.src lan
assert_value firewall.lanfweasytier.dest EasyTier
assert_value firewall.wanfweasytier.src wan
assert_value firewall.wanfweasytier.dest EasyTier
setup_forwarding_rules 'etfwlan'
assert_value firewall.easytierfwlan.dest lan
assert_missing firewall.easytierfwwan
assert_missing firewall.lanfweasytier
assert_missing firewall.wanfweasytier
setup_forwarding_rules ''
assert_missing firewall.easytierfwlan

# Disabling automatic firewall management removes all core rules but leaves Web rules alone.
sections=(
	easytierzone easytierfwlan easytierfwwan lanfweasytier wanfweasytier
	easytier_tcp_udp easytier_udp easytier_ws easytier_wss easytier_wg easytier_quic
	easytier_tcp easytier_wireguard easytier_socks5
)
for section in "${sections[@]}"; do
	UCI_STATE["firewall.$section"]="rule"
done
UCI_STATE[firewall.easytier_webserver]="rule"
setup_firewall_policy 0 0 ""
for section in "${sections[@]}"; do
	assert_missing "firewall.$section"
done
assert_value firewall.easytier_webserver rule

# Reapplying the same zone and forwarding configuration does not write UCI again.
UCI_WRITES=()
setup_firewall_zone 0
first_writes=${#UCI_WRITES[@]}
setup_firewall_zone 0
[[ ${#UCI_WRITES[@]} -eq $first_writes ]] || fail "zone update is not idempotent"
setup_forwarding_rules etfwlan
first_writes=${#UCI_WRITES[@]}
setup_forwarding_rules etfwlan
[[ ${#UCI_WRITES[@]} -eq $first_writes ]] || fail "forwarding update is not idempotent"

# First upgrade migrates legacy behavior once; later starts preserve the user's new choice.
reset_uci
UCI_STATE[easytier.main.auto_config_firewall]=1
migrate_router_input_policy main
assert_value easytier.main.allow_router_input 1
assert_value easytier.main.firewall_input_migration_version 1
[[ "${UCI_COMMITTED[easytier.main.allow_router_input]}" == 1 ]] || fail "Migration was not persisted"
UCI_STATE[easytier.main.allow_router_input]=0
migrate_router_input_policy main
assert_value easytier.main.allow_router_input 0
[[ "${UCI_COMMITS[*]}" == easytier ]] || fail "Migration must commit only once"

reset_uci
UCI_STATE[easytier.main.auto_config_firewall]=0
migrate_router_input_policy main
assert_value easytier.main.allow_router_input 0

reset_uci
UCI_STATE[easytier.main.auto_config_firewall]=1
UCI_STATE[easytier.main.allow_router_input]=0
migrate_router_input_policy main
assert_value easytier.main.allow_router_input 0

# An older configuration with neither field keeps the legacy default.
reset_uci
migrate_router_input_policy main
assert_value easytier.main.allow_router_input 1

echo "All firewall regression checks passed."
