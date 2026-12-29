#!/usr/bin/env bash

declare -A UCI_STATE=() UCI_PENDING=() UCI_COMMITTED=()
UCI_WRITES=()
UCI_COMMITS=()

reset_uci() {
	UCI_STATE=()
	UCI_PENDING=()
	UCI_COMMITTED=()
	UCI_WRITES=()
	UCI_COMMITS=()
	unset UCI_FAIL_COMMIT
}

uci() {
	if [[ "$1" == -q ]]; then shift; fi
	local command="$1" key package
	shift
	case "$command" in
		get)
			key="$1"
			[[ ${UCI_STATE[$key]+present} ]] || return 1
			printf '%s\n' "${UCI_STATE[$key]}"
			;;
		set)
			key="${1%%=*}"
			UCI_STATE["$key"]="${1#*=}"
			UCI_PENDING["${key%%.*}"]=1
			UCI_WRITES+=("$1")
			;;
		delete)
			for key in "${!UCI_STATE[@]}"; do
				if [[ "$key" == "$1" || "$key" == "$1".* ]]; then
					unset "UCI_STATE[$key]"
					UCI_PENDING["${key%%.*}"]=1
					UCI_WRITES+=("delete:$key")
				fi
			done
			;;
		commit)
			package="$1"
			UCI_COMMITS+=("$package")
			[[ "$package" != "${UCI_FAIL_COMMIT:-}" ]] || return 1
			for key in "${!UCI_COMMITTED[@]}"; do
				if [[ "$key" == "$package".* ]]; then unset "UCI_COMMITTED[$key]"; fi
			done
			for key in "${!UCI_STATE[@]}"; do
				if [[ "$key" == "$package".* ]]; then UCI_COMMITTED[$key]="${UCI_STATE[$key]}"; fi
			done
			unset "UCI_PENDING[$package]"
			;;
		changes)
			if [[ ${UCI_PENDING[$1]+present} ]]; then printf '%s\n' "$1"; fi
			;;
		*)
			echo "unsupported mock uci command: $command" >&2
			return 2
			;;
	esac
}

assert_value() {
	local key="$1" expected="$2"
	[[ ${UCI_STATE[$key]+present} && "${UCI_STATE[$key]}" == "$expected" ]] ||
		fail "$key expected '$expected', got '${UCI_STATE[$key]-<missing>}'"
}

assert_missing() {
	local key="$1"
	[[ ! ${UCI_STATE[$key]+present} ]] || fail "$key should be absent"
}
