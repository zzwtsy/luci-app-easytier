"""Check package files against an opkg index or the JSON output of apk adbdump."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import re
import sys
from pathlib import Path

from scripts.build.artifacts import PACKAGES, check_architecture, require_file


def _check_file(directory: Path, filename: str, size: str | int) -> Path:
    # Every feed is flat. Reject absolute paths, nested paths and symlinks
    # before inspecting data supplied by an index.
    package = directory / filename
    if not filename or package.name != filename or package.is_symlink() or not package.is_file():
        raise ValueError(f"Index references a missing or unsafe package: {filename}")
    if not str(size).isdecimal() or package.stat().st_size != int(size):
        raise ValueError(f"Package size mismatch: {package}")
    return package


def _check_required(found: set[str]) -> None:
    missing = set(PACKAGES) - found
    if missing:
        raise ValueError(f"Feed index is missing package records: {', '.join(sorted(missing))}")


def validate_opkg(directory: Path, arch: str | None = None) -> None:
    index = directory / "Packages.gz"
    require_file(index)
    with gzip.open(index, "rt", encoding="utf-8") as source:
        records = source.read().strip().split("\n\n")

    found = set()
    for record in records:
        if not record.strip():
            continue
        # Continuation lines in a Description must not override real fields.
        fields = dict(re.findall(r"^([^:\s]+):[ \t]*(.*)$", record, re.MULTILINE))
        name = fields.get("Package", "")
        filename = fields.get("Filename", "").removeprefix("./")
        package = _check_file(directory, filename, fields.get("Size", ""))
        if not name or not filename.startswith(name + "_") or not filename.endswith(".ipk"):
            raise ValueError(f"Package name mismatch: {name} in {filename}")
        if arch is not None:
            actual = fields.get("Architecture")
            check_architecture(name, actual, arch)
            if not filename.endswith(f"_{actual}.ipk"):
                raise ValueError(f"IPK filename does not match index architecture: {filename}")
        digest = hashlib.sha256()
        with package.open("rb") as source:
            while chunk := source.read(1024 * 1024):
                digest.update(chunk)
        if digest.hexdigest() != fields.get("SHA256sum"):
            raise ValueError(f"Package SHA256 mismatch: {package}")
        found.add(name)
    _check_required(found)


def validate_apk(directory: Path, data: dict, arch: str | None = None) -> None:
    if not isinstance(data, dict) or not isinstance(data.get("packages"), list):
        raise ValueError("Expected a packages list from apk adbdump")
    found = set()
    for entry in data["packages"]:
        if not isinstance(entry, dict):
            raise ValueError("Malformed APK package record")
        name = entry.get("name")
        version = entry.get("version")
        if not isinstance(name, str) or not name or not isinstance(version, str) or not version:
            raise ValueError("Missing APK package name or version")
        if arch is not None:
            check_architecture(name, entry.get("arch"), arch)
        # APK 'hashes' identifies the package, not the bytes of the whole
        # archive. The SDK checks the signed index before invoking this tool.
        _check_file(directory, f"{name}-{version}.apk", entry.get("file-size", ""))
        found.add(name)
    _check_required(found)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("opkg", "apk"))
    parser.add_argument("directory", type=Path)
    parser.add_argument("--arch", help="expected SDK package architecture")
    args = parser.parse_args()
    if args.mode == "opkg":
        validate_opkg(args.directory, args.arch)
    else:
        validate_apk(args.directory, json.load(sys.stdin), args.arch)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, EOFError) as error:
        raise SystemExit(f"Package index validation failed: {error}") from error
