#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=tests/lib/shell/fixtures.sh
. "$ROOT/tests/lib/shell/fixtures.sh"
# shellcheck source=tests/lib/shell/procd.sh
. "$ROOT/tests/lib/shell/procd.sh"

# Exercise the full init flow, including the Core watchdog and a separate Web instance.
CONFIG_VALUES=(
	[main.enabled]=1 [main.easytierbin]="$TMP/easytier-core" [main.etcmd]=config
	[main.check]=1 [main.checktime]=65 [main.checkip]='10.0.0.1 10.0.0.2'
	[main.web_enabled]=1 [main.webbin]="$TMP/easytier-web"
	[main.web_db_path]='/var/lib/easytier/my db' [main.web_protocol]=tcp
	[main.web_port]=11010 [main.web_api_port]=11211 [main.web_html_port]=11212
	[main.web_api_addr]=0.0.0.0 [main.web_html_addr]=192.168.1.10
	[main.web_fw_web]=1 [main.web_fw_api]=1 [main.web_disable_registration]=1
	[main.web_allow_auto_create_user]=1 [main.web_oidc_enabled]=1
	[main.web_oidc_client_secret]='private value' [main.web_oidc_scopes]='openid email'
	[main.web_webhook_enabled]=1 [main.web_webhook_secret]='webhook secret' [main.web_weblog]=warn
)
instances=()
# Called by the service modules loaded from the package entry point.
# shellcheck disable=SC2317,SC2329
procd_close_instance() {
	instances+=("$INSTANCE")
	case "$INSTANCE" in
		easytier_core) assert_args easytier_core "TOML" "$TMP/easytier-core" -c "$CONFIG_FILE" --console-log-level off ;;
		easytier_watchdog) assert_args easytier_watchdog "watchdog" /usr/libexec/easytier/watchdog 2 '10.0.0.1 10.0.0.2' ;;
		easytier_web)
			assert_args easytier_web "Web console" "$TMP/easytier-web" -d '/var/lib/easytier/my db' \
				-p tcp -c 11010 -a 11211 -l 11212 --web-server-addr 192.168.1.10 \
				--disable-registration --allow-auto-create-user --oidc-client-secret 'private value' \
				--oidc-scopes 'openid email' --webhook-secret 'webhook secret' --console-log-level warn
			;;
	esac
}
reload_triggers=()
# Called by service_triggers() in the dynamically loaded service module.
# shellcheck disable=SC2317,SC2329
procd_add_reload_trigger() { reload_triggers+=("$@"); }
service_triggers
[[ "${reload_triggers[*]}" == easytier ]] || fail "Expected a reload trigger for the easytier UCI package"

# Each enabled component can start alone without applying the other's retained settings.
(
	CONFIG_VALUES[main.enabled]=0
	start_service
	[[ "${instances[*]}" == easytier_web ]] || fail "Web-only startup launched the wrong instances"
	assert_missing network.EasyTier
	assert_missing firewall.easytierzone
	assert_value firewall.easytier_webserver.dest_port 11010
	assert_changes firewall $'sleep 5\nfirewall reload'
)
(
	CONFIG_VALUES[main.web_enabled]=0
	CONFIG_VALUES[main.check]=0
	CONFIG_VALUES[main.log]='' # An explicitly empty UCI value still selects the default log level.
	start_service
	[[ "${instances[*]}" == easytier_core ]] || fail "Core-only startup launched the wrong instances"
	assert_missing firewall.easytier_webserver
	assert_changes 'network firewall' $'sleep 5\nnetwork reload\nfirewall reload'
)

start_service
[[ "${instances[*]}" == 'easytier_core easytier_watchdog easytier_web' ]] || fail "Unexpected instance order"
assert_value firewall.easytier_webserver.dest_port 11010
assert_value firewall.easytier_webapi.dest_port 11211
assert_value firewall.easytier_webhtml.dest_port 11212
assert_changes 'network firewall' $'sleep 5\nnetwork reload\nfirewall reload'
[[ "${UCI_COMMITTED[network.EasyTier]}" == interface ]] || fail "Network interface was not committed"
[[ "${UCI_COMMITTED[firewall.easytier_webapi.dest_port]}" == 11211 ]] || fail "Web rule was not committed"

# Unchanged state must not cause a second commit or schedule any reload.
start_service
assert_changes '' ''

CONFIG_VALUES[main.enabled]=0
CONFIG_VALUES[main.web_enabled]=0
stop_service
assert_missing network.EasyTier
assert_missing firewall.easytierzone
assert_missing firewall.easytier_webserver
assert_missing firewall.easytier_webapi
assert_missing firewall.easytier_webhtml
assert_changes 'network firewall' $'sleep 5\nnetwork reload\nfirewall reload'
for key in "${!UCI_COMMITTED[@]}"; do
	[[ "$key" == easytier.* ]] || fail "Stopping left $key committed"
done
stop_service
assert_changes '' ''

# A failed commit must stay pending without triggering a reload of that package.
setup_network_interface mesh0 '' ''
commit_firewall_changes
assert_changes network $'sleep 5\nnetwork reload'
setup_firewall_zone 1
UCI_FAIL_COMMIT=firewall
commit_firewall_changes || :
assert_changes firewall ''
[[ -n "$(uci changes firewall)" ]] || fail "Failed commit discarded the pending firewall changes"
[[ ! ${UCI_COMMITTED[firewall.easytierzone]+present} ]] || fail "Failed firewall commit changed persistent state"
unset UCI_FAIL_COMMIT
commit_firewall_changes
assert_changes firewall $'sleep 5\nfirewall reload'
[[ -z "$(uci changes firewall)" ]] || fail "Successful retry did not clear pending changes"

# A network failure must not prevent a pending firewall update from being applied.
setup_network_interface mesh1 '' ''
setup_firewall_zone 0
UCI_FAIL_COMMIT=network
commit_firewall_changes || fail "Firewall update was skipped"
assert_changes 'network firewall' $'sleep 5\nfirewall reload'
[[ "${UCI_COMMITTED[network.EasyTier.device]}" == mesh0 ]] || fail "Failed network commit overwrote the previous device"
[[ "${UCI_COMMITTED[firewall.easytierzone.input]}" == REJECT ]] || fail "Firewall update did not persist"

echo "Service lifecycle regression checks passed."
