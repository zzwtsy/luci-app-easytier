#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."

# A failed search in process substitution is invisible to mapfile. Finish the
# search first, preserving both its exit status and arbitrary file names.
list="$(mktemp)"
trap 'rm -f "$list"' EXIT
collect() {
	local group=$1
	shift
	rg --files --hidden --no-ignore --sort path -0 "$@" > "$list" || {
		echo "Failed to enumerate $group files" >&2
		exit 1
	}
	mapfile -d '' -t files < "$list"
	(( ${#files[@]} )) || { echo "No $group files found" >&2; exit 1; }
}

collect Shell luci-app-easytier/root tests scripts .github/scripts .github/actions -g '!**/__pycache__/**' -g '!tests/fixtures/**'
count=0
for script in "${files[@]}"; do
	IFS= read -r first_line < "$script" || true
	case "$script" in
		luci-app-easytier/root/etc/init.d/*|luci-app-easytier/root/usr/libexec/easytier/*|.github/scripts/*.sh)
			[[ -x "$script" && "$first_line" == '#!'*sh* ]] || {
				echo "Expected an executable shell entry point with a shebang: $script" >&2
				exit 1
			}
			;;
	esac
	case "$first_line" in
		'#!'*bash*) dialect='bash' ;;
		'#!'*sh*) dialect='sh' ;;
		*) [[ "$script" == *.sh ]] || continue; dialect='sh' ;;
	esac
	if [[ "$script" == luci-app-easytier/root/* ]]; then dialect=busybox; fi
	shellcheck --external-sources --shell="$dialect" "$script"
	if [[ "$dialect" == bash ]]; then bash -n "$script"; else sh -n "$script"; fi
	((++count))
done
(( count )) || { echo "No shell scripts found" >&2; exit 1; }
echo "Checked $count shell scripts."

collect JavaScript luci-app-easytier/htdocs -g '*.js'
for script in "${files[@]}"; do node --check "$script"; done
echo "Checked ${#files[@]} LuCI scripts."
eslint luci-app-easytier/htdocs tests

collect JSON -g '*.json' -g '!node_modules/**' -g '!tmp/**' -g '!.git/**' -g '!tests/fixtures/**'
for file in "${files[@]}"; do
	python3 -m json.tool "$file" >/dev/null || { echo "Invalid JSON: $file" >&2; exit 1; }
done
echo "Checked ${#files[@]} JSON files."

msgfmt --check --check-header -o /dev/null luci-app-easytier/po/zh_Hans/easytier.po
msgfmt --check-format -o /dev/null luci-app-easytier/po/templates/easytier.pot
python3 -m scripts.checks.translations
python3 -m scripts.build.targets check
