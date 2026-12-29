#!/usr/bin/env python3
"""Check LuCI message catalogs. extract_sources() also supplies current PO references."""

from __future__ import annotations

import ast
import json
import pathlib
import re
import subprocess
import sys
from typing import NamedTuple


ROOT = pathlib.Path(__file__).resolve().parents[2]
APP_ROOT = ROOT / "luci-app-easytier"
POT = APP_ROOT / "po/templates/easytier.pot"
PO = APP_ROOT / "po/zh_Hans/easytier.po"
Key = tuple[str, str]  # msgctxt, msgid


class Entry(NamedTuple):
    translation: str
    references: list[str]
    fuzzy: bool


def parse_entries(text: str) -> dict[Key, Entry]:
    entries: dict[Key, Entry] = {}
    current: dict[str, str] = {}
    references: list[str] = []
    fuzzy = False
    active_field: str | None = None

    for line in [*text.splitlines(), ""]:
        if not line.strip():
            if current.get("msgid"):
                key = current.get("msgctxt", ""), current["msgid"]
                # Simplified Chinese has one plural form.
                translation = current.get("msgstr", current.get("msgstr[0]", ""))
                entries[key] = Entry(translation, references, fuzzy)
            current.clear()
            references = []
            fuzzy = False
            active_field = None
            continue
        if line.startswith("#:"):
            references.extend(line[2:].split())
        elif line.startswith("#,"):
            fuzzy |= "fuzzy" in line[2:].replace(",", " ").split()
        if line.startswith("#"):
            continue

        match = re.match(r'^(?:(msgctxt|msgid_plural|msgid|msgstr(?:\[\d+\])?)\s+)?\s*(".*")$', line)
        if match:
            field, value = match.groups()
            active_field = field or active_field
            if not active_field:
                raise ValueError(f"unexpected PO continuation: {line}")
            try:
                current[active_field] = current.get(active_field, "") + ast.literal_eval(value)
            except (SyntaxError, ValueError) as error:
                raise ValueError(f"invalid quoted PO string: {line}") from error
    return entries


def parse_catalog(text: str) -> set[Key]:
    return set(parse_entries(text))


def extract_sources() -> dict[Key, list[str]]:
    """Map each static message to its APP_ROOT-relative path:line references."""
    sources = sorted((APP_ROOT / "htdocs/luci-static/resources").rglob("*.js"))
    if not sources:
        raise ValueError("no LuCI JavaScript source files were found")
    relative_sources = [str(path.relative_to(APP_ROOT)) for path in sources]
    result = subprocess.run(
        [
            "xgettext",
            "--language=JavaScript",
            "--keyword=",
            "--keyword=_:1",
            "--keyword=_:1,2c",
            "--keyword=N_:2,3",
            "--keyword=N_:2,3,4c",
            "--from-code=UTF-8",
            "--output=-",
            *relative_sources,
        ],
        cwd=APP_ROOT,
        check=True,
        capture_output=True,
        text=True,
    )
    references = {key: entry.references for key, entry in parse_entries(result.stdout).items()}
    # Match LuCI's i18n-scan.pl fields, without including paths or RPC identifiers.
    for pattern in ("root/usr/share/luci/menu.d/*.json", "root/usr/share/rpcd/acl.d/*.json"):
        for path in sorted(APP_ROOT.glob(pattern)):
            text = path.read_text(encoding="utf-8")
            for match in re.finditer(r'"(?:title|description)"\s*:\s*("(?:[^"\\]|\\.)+")', text):
                message = json.loads(match[1])
                line = text.count("\n", 0, match.start()) + 1
                references.setdefault(("", message), []).append(f"{path.relative_to(APP_ROOT)}:{line}")
    for key, locations in extract_management_strings().items():
        references.setdefault(key, []).extend(locations)
    return references


def extract_management_strings() -> dict[Key, list[str]]:
    # Limit this to literal error/success arguments translated by common.js.
    # xgettext's Shell parser skips replies written as "else error ...; fi".
    helpers = [
        "root/usr/libexec/easytier/manage",
        "root/usr/libexec/easytier/update",
        "root/usr/share/easytier/manage-upload.sh",
    ]
    call = re.compile(
        r"(?:^|[;&|){])\s*(?:(?:then|else|do)\s+)?(?:error|success)\s+"
        r'''(?:"((?:[^"$`\\]|\\.)+)"|'([^']+)')(?=$|[\s;&|])'''
    )
    references: dict[Key, list[str]] = {}
    for helper in helpers:
        for number, line in enumerate((APP_ROOT / helper).read_text(encoding="utf-8").splitlines(), 1):
            if line.lstrip().startswith("#"):
                continue
            for match in call.finditer(line):
                message = match[2] or re.sub(r'\\([$"`\\])', r'\1', match[1])
                references.setdefault(("", message), []).append(f"{helper}:{number}")
    return references


def missing_catalog_keys(
    extracted: set[Key],
    catalogs: dict[str, set[Key]],
) -> dict[str, set[Key]]:
    return {name: extracted - entries for name, entries in catalogs.items() if extracted - entries}


def placeholders(message: str) -> list[str]:
    # LuCI String.format consumes positional arguments in order. Ignore escaped
    # percent signs and prose such as "100% free".
    tokens = re.findall(r"%(?:'.|0)?-?\d*(?:\.\d+)?[%bcdufosxXqhjtm]", message)
    return [token for token in tokens if not token.endswith("%")]


def catalog_errors(sources: dict[Key, list[str]], template: str, translated: str) -> list[str]:
    entries = parse_entries(translated)
    catalogs = {"POT": parse_catalog(template), "Chinese PO": set(entries)}
    expected = set(sources)
    errors = []
    for name, missing in missing_catalog_keys(expected, catalogs).items():
        for key in sorted(missing):
            errors.append(f"{name} is missing {key!r} ({', '.join(sources[key])})")
    for name, keys in catalogs.items():
        for key in sorted(keys - expected):
            errors.append(f"{name} has an unused key {key!r}")
    for key, entry in entries.items():
        if entry.fuzzy:
            errors.append(f"Chinese PO has a fuzzy translation for {key!r}")
        elif not entry.translation.strip():
            errors.append(f"Chinese PO has an empty translation for {key!r}")
        elif placeholders(key[1]) != placeholders(entry.translation):
            errors.append(f"Chinese PO has mismatched placeholders for {key!r}: {entry.translation!r}")
    return errors


def main() -> int:
    try:
        extracted = extract_sources()
        errors = catalog_errors(extracted, POT.read_text(encoding="utf-8"), PO.read_text(encoding="utf-8"))
        if errors:
            print("\n".join(errors), file=sys.stderr)
            return 1
        print(f"Translation keys are synchronized ({len(extracted)} strings).")
    except (OSError, subprocess.CalledProcessError, ValueError) as error:
        print(f"translation check failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
