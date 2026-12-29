#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
# shellcheck source=tests/lib/shell/fixtures.sh
. "$ROOT/tests/lib/shell/fixtures.sh"

# Limit each check to one round. The isolated PATH hides host ping, logger and sleep.
# Wait for an asynchronous restart request before inspecting its log.
cat >"$TMP/check.sh" <<'STUBS'
logger() { printf '%s\n' "$*" >>"$TRACE.log"; }
record_service() { printf '%s\n' "$*" >>"$TRACE"; }
sleep() { wait; printf 'sleep %s\n' "$1" >>"$TRACE"; exit 0; }
STUBS
sed 's|/etc/init.d/|record_service |g' "$ROOT/luci-app-easytier/root/usr/libexec/easytier/watchdog" >>"$TMP/check.sh"

check_round() {
	local minutes="$1" targets="$2" expected="$3" actual
	: >"$TMP/events"
	: >"$TMP/events.log"
	TRACE="$TMP/events" PATH="$TMP" /bin/sh "$TMP/check.sh" "$minutes" "$targets"
	actual="$(cat "$TMP/events")"
	[[ "$actual" == "$expected" ]] || fail "Targets '$targets' expected '$expected', got '$actual'"
}

check_round 2 '10.0.0.1' 'sleep 120'
grep -q 'ping utility is unavailable' "$TMP/events.log" || fail "Missing ping did not produce a warning"

cat >"$TMP/ping" <<'PING'
#!/bin/sh
printf 'ping %s\n' "$6" >>"$TRACE"
[ "$*" = "-4 -c 2 -W 4 ${REACHABLE:-10.0.0.1}" ]
PING
chmod +x "$TMP/ping"

check_round 0 '' 'sleep 120'
# Probe the same cases as the LuCI field.
while read -r rule target; do
	case "$rule" in
		accept) REACHABLE="$target" check_round 2 "$target" "ping $target"$'\nsleep 120' ;;
		reject)
			check_round 61 "$target" 'sleep 120'
			grep -q 'No valid IPv4' "$TMP/events.log" || fail "Invalid IPv4 did not produce a warning"
			;;
		*) fail "Unexpected rule: $rule" ;;
	esac
done <"$ROOT/tests/fixtures/watchdog-targets.txt"
check_round 08 '10.0.0.1' $'ping 10.0.0.1\nsleep 480'
check_round 1 '10.0.0.2 10.0.0.1 10.0.0.3' $'ping 10.0.0.2\nping 10.0.0.1\nsleep 60'
check_round 60 '10.0.0.2 10.0.0.255' $'ping 10.0.0.2\nping 10.0.0.255\neasytier restart\nsleep 3600'
check_round nope 'invalid 10.0.0.2' $'ping 10.0.0.2\neasytier restart\nsleep 120'

echo "Watchdog regression checks passed."
