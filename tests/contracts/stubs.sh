#!/bin/sh
# Injected into the real dispatchers. No programs are available via PATH.
# LuCI distinguishes booleans from strings. NUL ends each record so an output
# string can contain tabs, newlines or no characters at all.
json_init() { printf 'json_init\0'; }
json_add_boolean() { printf 'boolean\t%s\t%s\0' "$1" "$2"; }
json_add_string() { printf 'string\t%s\t%s\0' "$1" "$2"; }
json_dump() { printf 'json_dump\0'; }
dirname() { printf '%s\n' "${1%/*}"; }
ip() { :; }
sed() { :; }
cat() { IFS= read -r value < "$1" && printf '%s\n' "$value"; }
awk() {
	# Match the literal awk program used to pick the first pid.
	# shellcheck disable=SC2016
	[ "$1" = '{ print $1 }' ] || return 0
	read -r pid && echo "$pid"
}
logread() { echo 'EasyTier log message'; }
grep() {
	IFS= read -r line || return 1
	case "$1 $2" in
		'-q .') [ -n "$line" ] ;;
		'-i easytier') printf '%s\n' "$line" ;;
		*) return 1 ;;
	esac
}
tail() { [ "$1 $2" = '-n 200' ] && head; }
head() { IFS= read -r line && printf '%s\n' "$line"; }
if [ "$HAS_TIMEOUT" = 1 ]; then
	timeout() {
		case "$1" in
			2)
				[ "$3" = -V ] && [ "$2" = "$WEB_BIN" ] || return 124
				printf 'easytier-web v2.7.0\nignored\n' ;;
			5)
				# Record every argument separately even when it contains spaces.
				printf '%s\0' "$@" >> cli.argv
				shift 2
				printf '%s\n' "$*" >&2
				return "${CLI_EXIT:-0}" ;;
			*) return 2 ;;
		esac
	}
fi
pidof() {
	if [ "$1" = easytier-core ]; then
		[ "$CORE_RUNNING" = 1 ] && echo 41
		return
	fi
	[ "$1" = easytier-web ] || return 1
	# Simulate concurrent UCI edits between path validation and deletion.
	DB="${NEXT_DB:-$DB}"
	[ "$DROP_SECTION" != 1 ] || NO_SECTION=1
	[ "$RUNNING" = 1 ] && echo 42
}
rm() { printf '%s\n' "$@" >> removed; }
mktemp() {
	printf 'mktemp %s\n' "$*" >> log.actions
	printf '%s\n' 'temporary-log'
}
chmod() { printf 'chmod %s\n' "$*" >> log.actions; }
mv() { printf 'mv %s\n' "$*" >> log.actions; }
uci() {
	[ "$1" = -q ] && [ "$2" = get ] && [ "$NO_SECTION" != 1 ] || return 1
	case "$3" in
		'easytier.@easytier[0]') echo easytier ;;
		'easytier.@easytier[0].easytierbin') printf '%s\n' "$CORE_BIN" ;;
		'easytier.@easytier[0].webbin') printf '%s\n' "$WEB_BIN" ;;
		'easytier.@easytier[0].enabled') printf '%s\n' "$CORE_ENABLED" ;;
		'easytier.@easytier[0].web_enabled') printf '%s\n' "$WEB_ENABLED" ;;
		'easytier.@easytier[0].etcmd') printf '%s\n' "$MODE" ;;
		'easytier.@easytier[0].tunname') printf '%s\n' "$TUN" ;;
		'easytier.@easytier[0].web_db_path')
			[ -n "$DB" ] || return 1
			printf '%s\n' "$DB" ;;
		*) return 1 ;;
	esac
}
