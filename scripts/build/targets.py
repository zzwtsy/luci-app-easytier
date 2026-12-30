#!/usr/bin/env python3
"""Validate and expand the repository's OpenWrt target manifest."""

from __future__ import annotations

import argparse
import json
import pathlib
import re
import subprocess
import sys
from collections.abc import Iterable
from typing import Any

ROOT = pathlib.Path(__file__).resolve().parents[2]
MANIFEST = ROOT / "config/build-targets.json"
RELEASE_WORKFLOW = ROOT / ".github/workflows/build.yml"


def load_manifest(path: pathlib.Path = MANIFEST) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def workflow_architecture_options(workflow: str) -> list[str]:
    lines = workflow.splitlines()
    input_line = next(
        (index for index, line in enumerate(lines) if line == "      architecture:"),
        None,
    )
    if input_line is None:
        raise ValueError("workflow_dispatch architecture input is missing")

    options_line = next(
        (index for index in range(input_line + 1, len(lines)) if lines[index] == "        options:"),
        None,
    )
    if options_line is None:
        raise ValueError("workflow_dispatch architecture options are missing")

    options: list[str] = []
    for line in lines[options_line + 1 :]:
        match = re.fullmatch(r"          - ([A-Za-z0-9_.-]+)", line)
        if not match:
            break
        options.append(match.group(1))
    return options


def _validate_sdks(sdks: object) -> None:
    if not isinstance(sdks, list) or not sdks:
        raise ValueError("sdks must be a non-empty array")
    baselines: dict[str, str] = {}
    for sdk in sdks:
        if not isinstance(sdk, dict) or not isinstance(sdk.get("version"), str):
            raise ValueError("each SDK needs a version string")
        version = sdk["version"]
        if sdk.get("package_format") not in {"ipk", "apk"}:
            raise ValueError(f"unsupported package format for SDK {version}")
        expected_separator = "_" if sdk["package_format"] == "ipk" else "-"
        if sdk.get("package_separator") != expected_separator:
            raise ValueError(f"invalid package separator for SDK {version}")
        if "feed_aliases" in sdk:
            raise ValueError("feed_aliases would duplicate packages on Pages; use one feed_path per series")

        # Derive the series from the pinned SDK so a mislabeled entry cannot add a second build.
        series = version.rsplit(".", 1)[0]
        if series in baselines:
            if version == "SNAPSHOT":
                raise ValueError("duplicate SDK series SNAPSHOT: keep a single entry")
            raise ValueError(f"duplicate SDK series {series} ({baselines[series]}, {version}): "
                             "keep one entry with series and feed_path and update its version in place")
        baselines[series] = version
        if version == "SNAPSHOT":
            if sdk.get("stable") is not False or "series" in sdk or "feed_path" in sdk:
                raise ValueError("SNAPSHOT must be unstable and have no series or feed path")
            continue

        if sdk.get("stable") is not True or not re.fullmatch(r"[0-9]{2}\.[0-9]{2}\.(?:0|[1-9][0-9]*)", version):
            raise ValueError(f"expected a pinned stable SDK (YY.MM.patch) or SNAPSHOT, got {version!r}")
        if sdk.get("series") != series:
            raise ValueError(f"SDK {version} must declare series {series}")
        # Existing clients use the original point-release directory across SDK updates.
        path = sdk.get("feed_path")
        if not isinstance(path, str) or not re.fullmatch(re.escape(series) + r"(?:\.[0-9]+)?", path):
            raise ValueError(f"invalid feed path for series {series}: {path!r}")


def validate_manifest(data: dict[str, Any], workflow: str | None = None) -> None:
    if data.get("schema_version") != 2:
        raise ValueError("unsupported build target manifest schema_version")
    _validate_sdks(data.get("sdks"))

    release_arches = data.get("release_architectures")
    smoke_arches = data.get("pr_smoke_architectures")
    priority_arches = data.get("pr_smoke_priority_architectures")
    for name, arches in (
        ("release_architectures", release_arches),
        ("pr_smoke_architectures", smoke_arches),
        ("pr_smoke_priority_architectures", priority_arches),
    ):
        if not isinstance(arches, list) or not arches:
            raise ValueError(f"{name} must be a non-empty array")
        if len(arches) != len(set(arches)) or any(
            not isinstance(arch, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]*", arch)
            for arch in arches
        ):
            raise ValueError(f"{name} must contain unique non-empty strings")
    if not set(smoke_arches).issubset(release_arches):
        raise ValueError("PR smoke architectures must be present in release_architectures")
    if not set(priority_arches).issubset(smoke_arches):
        raise ValueError("priority smoke architectures must be present in pr_smoke_architectures")

    if workflow is not None:
        actual = workflow_architecture_options(workflow)
        expected = ["all", *release_arches]
        if actual != expected:
            raise ValueError(
                "workflow_dispatch architecture options do not match the manifest: "
                f"expected {expected}, found {actual}"
            )


def pr_scope(base: str, head: str) -> str:
    """Reduce the smoke matrix only for a complete PR diff of known paths."""
    if not all(re.fullmatch(r"[0-9a-fA-F]{40}", sha) for sha in (base, head)):
        return "full"

    # Use the merge base and keep both sides of renames, including deletions.
    try:
        diff = subprocess.run(
            ["git", "diff", "--no-renames", "-z", "--name-only", f"{base}...{head}", "--"],
            cwd=ROOT, capture_output=True, timeout=30,
        )
        paths = diff.stdout.decode("utf-8")
    except (OSError, subprocess.SubprocessError, UnicodeDecodeError):
        return "full"
    if diff.returncode or diff.stderr or not paths.endswith("\0"):
        return "full"

    scope = "checks"
    for path in paths[:-1].split("\0"):
        if path in {"README.md", "README_EN.md", "DEVELOPMENT.md", "DEVELOPMENT_EN.md"}:
            continue
        if path.startswith(("docs/", "tests/")):
            continue
        if path.startswith(("luci-app-easytier/htdocs/", "luci-app-easytier/root/", "luci-app-easytier/po/")):
            scope = "priority"
        else:
            return "full"
    return scope


def build_matrix(data: dict[str, Any], kind: str, selected: str = "all") -> list[dict[str, str | bool]]:
    sdks = data["sdks"]
    if kind == "release":
        architectures = data["release_architectures"]
        if selected != "all":
            if selected not in architectures:
                raise ValueError(f"unsupported architecture: {selected}")
            architectures = [selected]
    elif kind == "pr-priority":
        architectures = data["pr_smoke_priority_architectures"]
    elif kind == "pr-remaining":
        priority = set(data["pr_smoke_priority_architectures"])
        architectures = [arch for arch in data["pr_smoke_architectures"] if arch not in priority]
    else:
        raise ValueError(f"unsupported matrix kind: {kind}")
    return [
        {
            "arch": arch,
            "sdk": sdk["version"],
            "package_format": sdk["package_format"],
            "stable": sdk["stable"],
        }
        for arch in architectures
        for sdk in sdks
    ]


def sdk_summary(sdks: Iterable[dict[str, Any]]) -> str:
    return " · ".join(
        f"{sdk['series']} (SDK {sdk['version']}, {sdk['package_format'].upper()})"
        if sdk["stable"] else f"{sdk['version']} ({sdk['package_format'].upper()})"
        for sdk in sdks
    )


def write_github_output(path: pathlib.Path, key: str, value: str) -> None:
    with path.open("a", encoding="utf-8") as output:
        output.write(f"{key}={value}\n")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command", required=True)

    check_parser = subparsers.add_parser("check", help="validate the manifest and workflow options")
    check_parser.add_argument("--manifest", type=pathlib.Path, default=MANIFEST)
    check_parser.add_argument("--workflow", type=pathlib.Path, default=RELEASE_WORKFLOW)

    scope_parser = subparsers.add_parser("pr-scope", help="select PR smoke coverage from changed paths")
    scope_parser.add_argument("--base", required=True)
    scope_parser.add_argument("--head", required=True)
    scope_parser.add_argument("--github-output", type=pathlib.Path, required=True)

    matrix_parser = subparsers.add_parser("matrix", help="write a GitHub Actions build matrix")
    matrix_parser.add_argument("--kind", choices=("release", "pr-priority", "pr-remaining"), required=True)
    matrix_parser.add_argument("--selected", default="all")
    matrix_parser.add_argument("--github-output", type=pathlib.Path, required=True)

    sdk_parser = subparsers.add_parser("sdk-field", help="print one SDK metadata field")
    sdk_parser.add_argument("version")
    sdk_parser.add_argument("field", choices=("package_format", "package_separator", "stable"))

    args = parser.parse_args()
    try:
        if args.command == "pr-scope":
            scope = pr_scope(args.base, args.head)
            print(f"PR smoke scope: {scope}")
            write_github_output(args.github_output, "scope", scope)
            return 0

        data = load_manifest(getattr(args, "manifest", MANIFEST))
        workflow = getattr(args, "workflow", RELEASE_WORKFLOW)
        validate_manifest(data, workflow.read_text(encoding="utf-8") if args.command != "sdk-field" else None)
        if args.command == "check":
            print(
                f"Build manifest valid: {len(data['release_architectures'])} architectures, "
                f"{len(data['sdks'])} SDKs, "
                f"{len(data['release_architectures']) * len(data['sdks'])} release targets."
            )
            print(sdk_summary(data["sdks"]))
        elif args.command == "matrix":
            matrix = build_matrix(data, args.kind, args.selected)
            matrix_output = {"include": matrix}
            write_github_output(
                args.github_output,
                "build_matrix",
                json.dumps(matrix_output, separators=(",", ":")),
            )
            write_github_output(args.github_output, "expected_artifact_count", str(len(matrix)))
            if args.kind == "release":
                write_github_output(args.github_output, "sdk_summary", sdk_summary(data["sdks"]))
        else:
            sdk = next((item for item in data["sdks"] if item["version"] == args.version), None)
            if sdk is None:
                raise ValueError(f"unsupported SDK version: {args.version}")
            value = sdk[args.field]
            print(str(value).lower() if isinstance(value, bool) else value)
    except (OSError, json.JSONDecodeError, KeyError, TypeError, ValueError) as error:
        print(f"build target check failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
