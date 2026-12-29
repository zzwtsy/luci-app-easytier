#!/usr/bin/env bash

# shellcheck source=tests/lib/shell/uci.sh
. "$ROOT/tests/lib/shell/uci.sh"

# Load exactly the modules listed by the init script, with host service calls redirected.
while read -r command path; do
	[[ "$command" == . && "$path" == /usr/share/easytier/*.sh ]] || continue
	sed 's|/etc/init.d/|record_service |g' "$ROOT/luci-app-easytier/root$path" >"$TMP/module.sh"
	# shellcheck disable=SC1091
	. "$TMP/module.sh"
done <"$ROOT/luci-app-easytier/root/etc/init.d/easytier"

# These callbacks run in the delayed reload subshell, so use a file for observations.
sleep() { printf 'sleep %s\n' "$*" >>"$TMP/reloads"; }
record_service() { printf '%s\n' "$*" >>"$TMP/reloads"; }

assert_changes() {
	local commits="$1" reloads="$2"
	wait
	[[ "${UCI_COMMITS[*]}" == "$commits" ]] || fail "Expected commits '$commits', got '${UCI_COMMITS[*]}'"
	local actual
	actual="$(cat "$TMP/reloads")"
	[[ "$actual" == "$reloads" ]] || fail "Expected reloads '$reloads', got '$actual'"
	UCI_COMMITS=()
	: >"$TMP/reloads"
}

: >"$TMP/reloads"
declare -A CONFIG_VALUES=()
declare -A LIST_VALUES=()
declare -A PROCD_STREAMS=()
declare -A LIMITS=()
COMMAND_ARGS=()
ENV_ARGS=()
RESPAWN=()
PROCD_FILES=()
INSTANCE=
LOG_MESSAGES=()
CONFIG_PACKAGE=

config_load() {
	[[ "$1" == easytier ]] || fail "Expected the easytier UCI package, got '$1'"
	CONFIG_PACKAGE="$1"
}

config_foreach() {
	local callback="$1" type="$2"
	[[ "$CONFIG_PACKAGE" == easytier ]] || fail "Configuration was not loaded"
	[[ "$type" == easytier ]] || fail "Expected an easytier section, got '$type'"
	shift 2
	"$callback" main "$@"
}

config_get() {
	local destination="$1" key="$2.$3" default="${4-}" entries
	# A UCI list can also be queried as a space-separated string.
	entries="${LIST_VALUES[$key]-}"
	entries="${entries//$'\n'/ }"
	# OpenWrt's config_get falls back for both absent and empty options.
	printf -v "$destination" '%s' "${CONFIG_VALUES[$key]:-${entries:-$default}}"
}

config_list_foreach() {
	local section="$1" option="$2" callback="$3" key entries entry
	shift 3
	key="$section.$option"
	entries="${LIST_VALUES[$key]-}"
	[ -n "$entries" ] || return 0
	while IFS= read -r entry; do
		[ -n "$entry" ] && "$callback" "$entry" "$@"
	done <<<"$entries"
}

procd_open_instance() {
	INSTANCE="$1"
	COMMAND_ARGS=()
	ENV_ARGS=()
	RESPAWN=()
	PROCD_FILES=()
	LIMITS=()
	PROCD_STREAMS=()
}

procd_set_param() {
	local parameter="$1" limit
	shift
	# A second set replaces the entire procd array, including its executable.
	case "$parameter" in
		command) COMMAND_ARGS=("$@") ;;
		file)
			# Used by service-core.test.sh to check reload tracking.
			# shellcheck disable=SC2034
			PROCD_FILES=("$@")
			;;
		env)
			# Captured for Core environment assertions and optional --check-config.
			# shellcheck disable=SC2034
			ENV_ARGS=("$@")
			;;
		respawn) RESPAWN=("$@") ;;
		limits)
			LIMITS=()
			for limit in "$@"; do LIMITS["${limit%%=*}"]="${limit#*=}"; done
			;;
		stdout|stderr) PROCD_STREAMS[$parameter]="$*" ;;
		*) fail "Unsupported procd parameter '$parameter'" ;;
	esac
}

procd_append_param() {
	local parameter="$1"
	shift
	case "$parameter" in
		command) COMMAND_ARGS+=("$@") ;;
		*) fail "Unsupported procd append parameter '$parameter'" ;;
	esac
}

procd_close_instance() { :; }
logger() { LOG_MESSAGES+=("$*"); }

assert_args() {
	local instance="$1" description="$2" index
	shift 2
	[[ "$INSTANCE" == "$instance" ]] || fail "$description did not open $instance"
	[[ ${#RESPAWN[@]} == 3 && "${RESPAWN[*]}" == '3600 5 5' ]] ||
		fail "$instance expected respawn 3600 5 5, got '${RESPAWN[*]}'"
	if [[ "$instance" == easytier_core || "$instance" == easytier_web ]]; then
		[[ "${PROCD_STREAMS[stdout]-}" == 1 && "${PROCD_STREAMS[stderr]-}" == 1 ]] ||
			fail "$instance must forward stdout and stderr to the system log"
	fi
	if [[ "$instance" == easytier_core ]]; then
		[[ "${LIMITS[core]-}" == unlimited && "${LIMITS[nofile]-}" == '1000000 1000000' ]] ||
			fail "Unexpected Core process limits: core=${LIMITS[core]-} nofile=${LIMITS[nofile]-}"
	fi
	local -a expected=("$@")
	[[ ${#COMMAND_ARGS[@]} -eq ${#expected[@]} ]] ||
		fail "$description expected ${#expected[@]} arguments, got ${#COMMAND_ARGS[@]}: ${COMMAND_ARGS[*]}"
	for index in "${!expected[@]}"; do
		[[ "${COMMAND_ARGS[$index]}" == "${expected[$index]}" ]] ||
			fail "$description argument $index expected '${expected[$index]}', got '${COMMAND_ARGS[$index]}'"
	done
}

assert_option_values() {
	local option="$1" index
	shift
	local -a actual=() expected=("$@")
	for index in "${!COMMAND_ARGS[@]}"; do
		if [[ "${COMMAND_ARGS[$index]}" == "$option" ]]; then
			actual+=("${COMMAND_ARGS[$((index + 1))]-}")
		fi
	done
	[[ ${#actual[@]} -eq ${#expected[@]} ]] || fail "$option has the wrong number of values"
	for index in "${!expected[@]}"; do
		[[ "${actual[$index]}" == "${expected[$index]}" ]] || fail "$option lost an argument boundary"
	done
}

assert_version_probes() {
	local actual
	actual="$(cat "$TMP/probes")"
	[[ "$actual" == "$1" ]] || fail "Expected version probes '$1', got '$actual'"
	: >"$TMP/probes"
}

: >"$TMP/probes"
mkdir -p "$TMP/etc"
printf '[network]\n' >"$TMP/etc/config.toml"
cat >"$TMP/easytier-core" <<'EOF'
#!/bin/sh
if [ "$#" -eq 1 ] && [ "$1" = -V ]; then
	printf '%s\n' "${0##*/}" >>"${0%/*}/probes"
	printf '%s\n' "${TEST_BINARY_VERSION-${0##*/} 2.7.2-2d5d1c9e-20261223}"
	exit "${TEST_VERSION_EXIT:-0}"
fi
if [ "$1" = --check-config ] && [ "$2" = --config-file ] && [ "$3" = /dev/null ]; then
	shift 3
	printf '%s\n' "$@" >"${0%/*}/checked-cidrs"
	exit "${TEST_CIDR_EXIT:-0}"
fi
if [ "$#" -eq 4 ] && [ "$1" = --check-config ] && [ "$2" = --config-file ] &&
	[ "${3%.*}" = "${0%/*}/easytier-cli.toml" ] && [ "$4" = --disable-env-parsing ]; then
	[ -s "$3" ] && [ "$(stat -c %a "$3")" = 600 ] || exit 1
	cp "$3" "${0%/*}/checked-overlay"
	exit "${TEST_OVERLAY_EXIT:-0}"
fi
[ "$#" -eq 3 ] && [ "$1" = --check-config ] && [ "$2" = --config-file ] && [ "$3" = "${0%/*}/etc/config.toml" ]
EOF
chmod 0755 "$TMP/easytier-core"
ln -s easytier-core "$TMP/easytier-web"

uci set easytier.main.allow_router_input=0
uci set easytier.main.firewall_input_migration_version=1
uci commit easytier
UCI_COMMITS=()
# Used by check_core_toml in the dynamically loaded service module.
# shellcheck disable=SC2034
CONFIG_FILE="$TMP/etc/config.toml"
# shellcheck disable=SC2034
CLI_OVERLAY="$TMP/easytier-cli.toml"
