#!/bin/sh

UPLOAD=/tmp/easytier-upload
# 上传体积在前端和设备端都会检查；设备端限制才是实际安装边界。
MAX_UPLOAD_SIZE=104857600
WORKDIR=
INSTALL_COMMITTED=0
TRANSACTION_FINISHED=0

# 手动上传和在线更新共用进程锁。进程退出时自动释放。
lock_install() {
	exec 9>>/var/lock/easytier-install.lock
	flock -n 9
}

binary_version() {
	# 官方程序的 -V 输出形如 easytier-core 2.7.0-8b7f1f01。
	printf '%s\n' "$1" | awk -v name="$2" '
		NR == 1 && $1 == name && $2 ~ /^v?[0-9]+\.[0-9]+\.[0-9]+(-[[:alnum:]._-]+)?$/ {
			sub(/^v/, "", $2); sub(/-.*/, "", $2); print $2; found=1
		}
		END { if (!found) exit 1 }
	'
}

valid_binary() {
	local path="$1" magic output
	# 先检查 ELF 文件头，再在超时保护下核对版本输出，避免把任意上传文件安装为程序。
	magic="$(dd if="$path" bs=4 count=1 2>/dev/null)"
	[ "$magic" = "$(printf '\177ELF')" ] || return 1
	command -v timeout >/dev/null 2>&1 || return 1
	output="$(timeout 10 "$path" -V 2>&1)" || return 1
	if [ -n "$3" ]; then
		[ "$(binary_version "$output" "$2")" = "$3" ]
		return
	fi
	printf '%s' "$output" | grep -qi easytier
}

check_upload() {
	local size
	# 上传临时文件必须是普通文件且不能是符号链接，大小由服务端重新读取确认。
	if [ -f "$UPLOAD" ] && [ ! -L "$UPLOAD" ]; then :; else error "No uploaded file was found"; fi
	size="$(wc -c <"$UPLOAD" 2>/dev/null)"
	case "$size" in ''|*[!0-9]*) error "Unable to read the uploaded file size" ;; esac
	if [ "$size" -gt 0 ] && [ "$size" -le "$MAX_UPLOAD_SIZE" ]; then :; else error "Uploaded file must be between 1 byte and 100 MiB"; fi
}

destination_for() {
	local name="$1" core_dir
	# 只接受三个已知产物名；CLI 与 Core 放在同一目录，其他名字不能选择任意目标路径。
	case "$name" in
		easytier-core)
			DESTINATION="$(config_value easytierbin)"
			[ -n "$DESTINATION" ] || DESTINATION=/usr/bin/easytier-core
			;;
		easytier-cli)
			core_dir="$(dirname "$(config_value easytierbin)")"
			[ "$core_dir" != . ] || core_dir=/usr/bin
			DESTINATION="$core_dir/easytier-cli"
			;;
		easytier-web-embed)
			DESTINATION="$(config_value webbin)"
			[ -n "$DESTINATION" ] || DESTINATION=/usr/bin/easytier-web
			;;
		*) return 1 ;;
	esac
	case "$DESTINATION" in
		/*) ;;
		*) return 1 ;;
	esac
	case "$DESTINATION" in *..*|*[!A-Za-z0-9_./-]*) return 1 ;; esac
}

stage_binary() {
	local source="$1" name="$2" directory temporary expected_path="${3:-}" version="${4:-}"
	destination_for "$name" || return 1
	[ -z "$expected_path" ] || [ "$DESTINATION" = "$expected_path" ] || return 1
	directory="$(dirname "$DESTINATION")"
	[ -d "$directory" ] && [ -w "$directory" ] || return 1
	[ ! -d "$DESTINATION" ] || return 1
	if grep -F -x "$DESTINATION" "$WORKDIR/staged-destinations" >/dev/null 2>&1; then
		return 1
	fi
	# 在目标目录内暂存，校验成功后才能原子替换目标文件。
	temporary="$(mktemp "$directory/.easytier-install.XXXXXX")" || return 1
	if [ -n "$version" ]; then
		# 在线安装只流式提取已校验 ZIP 的固定成员，避免在 /tmp 再保留一份程序。
		(ulimit -f 204800 && unzip -p "$WORKDIR/release.zip" "$source") >"$temporary" 2>/dev/null || {
			rm -f -- "$temporary"
			return 1
		}
		[ "$(wc -c <"$temporary")" -le "$MAX_UPLOAD_SIZE" ] || { rm -f -- "$temporary"; return 1; }
	else
		cp "$source" "$temporary" || { rm -f -- "$temporary"; return 1; }
	fi
	if ! chmod 0755 "$temporary" || ! valid_binary "$temporary" "$name" "$version"; then
		rm -f -- "$temporary"
		return 1
	fi
	printf '%s\n' "$DESTINATION" >>"$WORKDIR/staged-destinations" || {
		rm -f -- "$temporary"
		return 1
	}
	printf '%s|%s\n' "$DESTINATION" "$temporary" >>"$WORKDIR/staged-files" || {
		rm -f -- "$temporary"
		return 1
	}
}

cleanup_install() {
	local destination temporary backup had_old
	if [ -n "$WORKDIR" ] && [ -d "$WORKDIR" ]; then
		if [ "$INSTALL_COMMITTED" != 1 ] && [ "$TRANSACTION_FINISHED" != 1 ] && [ -f "$WORKDIR/transaction" ] && [ -s "$WORKDIR/transaction" ]; then
			rollback_install
		fi
		if [ -f "$WORKDIR/staged-files" ]; then
			while IFS='|' read -r destination temporary; do
				[ -n "$temporary" ] && rm -f -- "$temporary"
			done <"$WORKDIR/staged-files"
		fi
		rm -rf "$WORKDIR"
	fi
	rm -f -- "$UPLOAD"
}

rollback_install() {
	local destination temporary backup had_old
	# 安装任一步失败时删除已放入的新文件，并把事务日志记录的旧文件恢复原位。
	if [ -f "$WORKDIR/installed-files" ]; then
		while IFS= read -r destination; do
			[ -n "$destination" ] && rm -f -- "$destination"
		done <"$WORKDIR/installed-files"
	fi
	if [ -f "$WORKDIR/transaction" ]; then
		while IFS='|' read -r destination temporary backup had_old; do
			[ -n "$temporary" ] && rm -f -- "$temporary"
			if [ "$had_old" = 1 ] && { [ -e "$backup" ] || [ -L "$backup" ]; }; then
				mv -f -- "$backup" "$destination"
			fi
		done <"$WORKDIR/transaction"
	fi
	TRANSACTION_FINISHED=1
}

commit_staged() {
	local destination temporary backup had_old
	# 先记录每个目标的旧状态并备份旧文件，再逐个放入新文件；失败时统一回滚。
	: >"$WORKDIR/transaction"
	: >"$WORKDIR/installed-files"
	while IFS='|' read -r destination temporary; do
		[ -n "$destination" ] || continue
		backup="$destination.easytier-backup-$$"
		if [ ! -e "$backup" ] && [ ! -L "$backup" ]; then :; else rollback_install; return 1; fi
		had_old=0
		if [ -e "$destination" ] || [ -L "$destination" ]; then
			[ ! -d "$destination" ] || { rollback_install; return 1; }
			had_old=1
		fi
		printf '%s|%s|%s|%s\n' "$destination" "$temporary" "$backup" "$had_old" >>"$WORKDIR/transaction" || {
			rollback_install
			return 1
		}
		if [ "$had_old" = 1 ]; then
			mv -- "$destination" "$backup" || { rollback_install; return 1; }
		fi
	done <"$WORKDIR/staged-files"

	while IFS='|' read -r destination temporary backup had_old; do
		[ -n "$destination" ] || continue
		printf '%s\n' "$destination" >>"$WORKDIR/installed-files" || {
			rollback_install
			return 1
		}
		mv -- "$temporary" "$destination" || { rollback_install; return 1; }
	done <"$WORKDIR/transaction"

	# 所有目标已就位。删除备份后不再具备完整的回滚条件。
	INSTALL_COMMITTED=1
	TRANSACTION_FINISHED=1
	while IFS='|' read -r destination temporary backup had_old; do
		[ "$had_old" = 1 ] && rm -f -- "$backup"
	done <"$WORKDIR/transaction"
	return 0
}

safe_archive_entries() {
	local entry
	# 在调用解压器前拒绝绝对路径、父目录跳转和不支持的成员名字符。
	while IFS= read -r entry; do
		[ -n "$entry" ] || continue
		case "$entry" in
			/*|*[!A-Za-z0-9._/-]*) return 1 ;;
		esac
		case "/$entry/" in */../*) return 1 ;; esac
		case "${entry##*/}" in
			easytier-core|easytier-cli|easytier-web-embed) ;;
			*) case "$entry" in */) ;; *) return 1 ;; esac ;;
		esac
	done
}

install_archive() {
	local archive_name="$1" list entry member name found=0
	WORKDIR="$(mktemp -d /tmp/easytier-install.XXXXXX)" || return 1
	: >"$WORKDIR/staged-files"
	: >"$WORKDIR/staged-destinations"
	# 先列出并检查归档目录，再只提取名称匹配的 EasyTier 二进制到临时目录。
	case "$archive_name" in
		*.zip)
			command -v unzip >/dev/null 2>&1 || return 1
			list="$(unzip -Z1 "$UPLOAD" 2>/dev/null)" || return 1
			printf '%s\n' "$list" | safe_archive_entries || return 1
			;;
		*.tar.gz|*.tgz)
			list="$(tar -tzf "$UPLOAD" 2>/dev/null)" || return 1
			printf '%s\n' "$list" | safe_archive_entries || return 1
			;;
		*.tar)
			list="$(tar -tf "$UPLOAD" 2>/dev/null)" || return 1
			printf '%s\n' "$list" | safe_archive_entries || return 1
			;;
		*) return 1 ;;
	esac
	ulimit -f 204800 2>/dev/null || true

	for name in easytier-core easytier-cli easytier-web-embed; do
		member=""
		while IFS= read -r entry; do
			[ "${entry##*/}" = "$name" ] || continue
			[ -z "$member" ] || return 1
			member="$entry"
		done <<EOF
$list
EOF
		[ -n "$member" ] || continue
		case "$archive_name" in
			*.zip) unzip -p "$UPLOAD" "$member" >"$WORKDIR/$name" 2>/dev/null ;;
			*.tar.gz|*.tgz) tar -xOzf "$UPLOAD" "$member" >"$WORKDIR/$name" 2>/dev/null ;;
			*.tar) tar -xOf "$UPLOAD" "$member" >"$WORKDIR/$name" 2>/dev/null ;;
		esac
		if [ -s "$WORKDIR/$name" ] && [ "$(wc -c <"$WORKDIR/$name")" -le "$MAX_UPLOAD_SIZE" ]; then :; else {
			return 1
		}; fi
		stage_binary "$WORKDIR/$name" "$name" || return 1
		found=$((found + 1))
	done
	[ "$found" -gt 0 ] || return 1
	commit_staged
}

install_upload() {
	local name="$1"
	# 退出时统一清理上传文件和暂存目录；安装失败的 trap 会先尝试恢复事务。
	trap 'cleanup_install' EXIT
	check_upload
	case "$name" in
		easytier-core|easytier-cli|easytier-web-embed)
			WORKDIR="$(mktemp -d /tmp/easytier-install.XXXXXX)" || error "Unable to create a temporary directory"
			: >"$WORKDIR/staged-files"
			: >"$WORKDIR/staged-destinations"
			stage_binary "$UPLOAD" "$name" || error "Binary validation or staging failed"
			commit_staged || error "Installation failed; previous files were restored"
			;;
		*.zip|*.tar.gz|*.tgz|*.tar)
			install_archive "$name" || error "Archive is invalid or contains no valid EasyTier binary"
			;;
		*) error "Unsupported upload file" ;;
	esac
	success "EasyTier program installed. Restart the service to apply the change."
}
