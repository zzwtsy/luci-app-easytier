#!/bin/sh

trusted_path() {
	[ -O "$1" ] && [ "$(find "$1" -maxdepth 0 ! -perm -020 ! -perm -002 -print)" = "$1" ]
}

# 只允许安装标准文件名，并确认 Web 不会解析到这两个目标之一。
update_paths() {
	local path directory web file parent
	[ "$(uci -q get 'easytier.@easytier[0]')" = easytier ] || fail_update config
	destination_for easytier-core || fail_update path
	path="$DESTINATION"
	case "$path" in /*/easytier-core) ;; *) fail_update path ;; esac
	directory="$(dirname "$path")"
	[ -d "$directory" ] && [ -w "$directory" ] || fail_update path
	[ "$(readlink -f "$directory")" = "$directory" ] || fail_update path
	# 防止其他用户替换暂存文件或其上级目录。允许 /tmp 下属于 root 的私有子目录。
	parent="$directory"
	while [ -n "$parent" ]; do
		if [ "$parent" = /tmp ] && [ "$parent" != "$directory" ] && [ -k /tmp ]; then break; fi
		trusted_path "$parent" || fail_update path
		parent="${parent%/*}"
	done
	web="$(config_value webbin)"
	web="$(readlink -f "${web:-/usr/bin/easytier-web}")"
	for file in "$path" "$directory/easytier-cli"; do
		[ "$file" != "$web" ] && [ ! -L "$file" ] || fail_update path
		if [ -e "$file" ]; then
			[ -f "$file" ] && [ -x "$file" ] || fail_update path
			trusted_path "$file" || fail_update path
		fi
	done
	[ -z "$CORE_PATH" ] || [ "$path" = "$CORE_PATH" ] || fail_update stale
	CORE_PATH="$path"
	CLI_PATH="$directory/easytier-cli"
}

installed_version() {
	local output
	[ -f "$1" ] || return 0
	output="$(timeout 10 "$1" -V 2>/dev/null)" || return 1
	binary_version "$output" "$2"
}

# 不因升级其中一个程序而降级另一个。按数字比较，避免把 2.10 排在 2.9 之前。
is_newer() {
	awk -v a="$1" -v b="$2" 'BEGIN {
		split(a, x, "."); split(b, y, ".")
		for (i=1; i<=3; i++) {
			if (x[i]+0 != y[i]+0) exit !(x[i]+0 > y[i]+0)
		}
		exit 1
	}'
}

check_release() {
	update_paths
	ARCH="$(release_arch)" || fail_update arch
	CURRENT="$(installed_version "$CORE_PATH" easytier-core)" || fail_update version
	CLI_CURRENT="$(installed_version "$CLI_PATH" easytier-cli)" || fail_update version
	release_latest
	if is_newer "$CURRENT" "$VERSION" || is_newer "$CLI_CURRENT" "$VERSION" ||
		{ [ "$CURRENT" = "$VERSION" ] && [ "$CLI_CURRENT" = "$VERSION" ]; }; then
		emit_update current
	else
		emit_update available
	fi
}

check_targets_unchanged() {
	update_paths
	local core cli
	core="$(installed_version "$CORE_PATH" easytier-core)" || fail_update version
	cli="$(installed_version "$CLI_PATH" easytier-cli)" || fail_update version
	[ "$core" = "$CURRENT" ] && [ "$cli" = "$CLI_CURRENT" ] || fail_update stale
}

check_members() {
	local prefix="easytier-linux-$ARCH" space required file size
	# 仅接受唯一的 Core、CLI 成员。其他文件（包括 Web）不解压。
	unzip -l "$WORKDIR/release.zip" >"$WORKDIR/entries" 2>/dev/null || fail_update archive
	required="$(awk -v prefix="$prefix/" '
		$4 == prefix "easytier-core" || $4 == prefix "easytier-cli" {
			if (NF != 4 || ++seen[$4] != 1 || $1 <= 0 || $1 > 104857600) exit 1
			total += $1; count++
		}
		END { if (count != 2) exit 1; print int((total+1023)/1024) }
	' "$WORKDIR/entries")" || fail_update archive
	# 备份固件内置程序时，OverlayFS 可能先把只读层的文件复制到可写层。
	for file in "$CORE_PATH" "$CLI_PATH"; do
		if [ -f "$file" ] && [ -f "/rom$file" ] && [ ! -e "/overlay/upper$file" ]; then
			size="$(wc -c <"$file")" || fail_update space
			required=$((required + (size + 1023) / 1024))
		fi
	done
	space="$(df -Pk "$(dirname "$CORE_PATH")" | awk 'NR == 2 {print $4}')"
	case "$space" in ''|*[!0-9]*) fail_update space ;; esac
	[ "$space" -ge "$((required + 1024))" ] || fail_update space
}

install_release() {
	[ "$(release_arch)" = "$ARCH" ] || fail_update arch
	check_targets_unchanged
	release_download
	update_paths
	check_members
	emit_update installing
	: >"$WORKDIR/staged-files" || fail_update space
	: >"$WORKDIR/staged-destinations" || fail_update space
	stage_binary "easytier-linux-$ARCH/easytier-core" easytier-core "$CORE_PATH" "$VERSION" || fail_update archive
	stage_binary "easytier-linux-$ARCH/easytier-cli" easytier-cli "$CLI_PATH" "$VERSION" || fail_update archive
	check_targets_unchanged
	commit_staged || fail_update install
	CURRENT="$VERSION"
	CLI_CURRENT="$VERSION"
	emit_update installed
}
