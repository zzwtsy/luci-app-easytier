"""Validate SDK packages and write a guide that names the actual build outputs."""

from __future__ import annotations

import json
import os
import re
import subprocess
from pathlib import Path

from scripts.build.targets import (
    RELEASE_WORKFLOW,
    ROOT,
    load_manifest,
    validate_manifest,
)

CORE_PACKAGES = ("easytier", "easytier-noweb")
PACKAGES = (*CORE_PACKAGES, "luci-app-easytier", "luci-i18n-easytier-zh-cn")


def versions() -> dict[str, str]:
    content = (ROOT / "version.mk").read_text(encoding="utf-8")
    values = dict(re.findall(r"^(EASYTIER_DEFAULT_VERSION|LUCI_APP_VERSION):?=(\S+)$", content, re.MULTILINE))
    return {name: values["LUCI_APP_VERSION" if name.startswith("luci-") else "EASYTIER_DEFAULT_VERSION"]
            for name in PACKAGES}


def require_file(path: Path) -> None:
    if path.is_symlink() or not path.is_file() or not path.stat().st_size:
        raise ValueError(f"Missing {path.name} or invalid file in {path.parent}")


def release_targets(root: Path) -> list[tuple[Path, str, dict]]:
    """Check the entire architecture × SDK product, including Snapshot."""
    data = load_manifest()
    validate_manifest(data, RELEASE_WORKFLOW.read_text(encoding="utf-8"))
    targets = [(root / f"{arch}-{sdk['version']}", arch, sdk)
               for arch in data["release_architectures"] for sdk in data["sdks"]]
    if len(list(root.iterdir())) != len(targets):
        raise ValueError(f"Expected {len(targets)} build artifacts in {root}")
    for directory, _, _ in targets:
        if directory.is_symlink() or not directory.is_dir():
            raise ValueError(f"Missing artifact directory {directory.name}")
    return targets


def check_architecture(name: str, actual: str | None, expected: str) -> None:
    # OpenWrt uses "all" for architecture-independent IPKs and "noarch" for APKs.
    # The two packages shipping native EasyTier executables always need an exact match.
    if name not in CORE_PACKAGES and actual in ("all", "noarch"):
        return
    if actual != expected:
        raise ValueError(f"Package architecture mismatch for {name}: expected {expected}, got {actual!r}")


def package_files(directory: Path, sdk: dict, arch: str | None = None) -> dict[str, Path]:
    # A translation package can omit the release suffix. IPKs append the
    # architecture after '_', whereas APKs end immediately after the revision.
    ipk = sdk["package_format"] == "ipk"
    suffix = r"(?:-r?[0-9]+)?(?:_(?P<arch>[A-Za-z0-9_.+-]+))?\.ipk" if ipk else r"(?:-r[0-9]+)?\.apk"
    result = {}
    for name, version in versions().items():
        prefix = name + sdk["package_separator"]
        candidates = list(directory.glob(f"{prefix}[0-9]*.{sdk['package_format']}"))
        pattern = re.escape(prefix + version) + suffix
        match = re.fullmatch(pattern, candidates[0].name) if len(candidates) == 1 else None
        if not match:
            raise ValueError(f"Missing {name} package or ambiguous/wrong version (expected {version}) in {directory}")
        if ipk and not match["arch"]:
            raise ValueError(f"Missing IPK architecture for {name}: {candidates[0].name}")
        if ipk and arch is not None:
            check_architecture(name, match["arch"], arch)
        require_file(candidates[0])
        result[name] = candidates[0]
    return result


def release_packages(directory: Path, sdk: dict, arch: str) -> list[Path]:
    # Check the four required packages, then retain every package referenced
    # by the signed index, including additional translations.
    package_files(directory, sdk, arch)
    files = sorted(directory.glob(f"*.{sdk['package_format']}"))
    for path in files:
        require_file(path)
    return files


def index_files(directory: Path, sdk: dict, signed: bool) -> list[Path]:
    if sdk["package_format"] == "ipk":
        names = ["Packages", "Packages.gz"]
        if signed:
            names.append("Packages.sig")
    else:
        names = ["packages.adb"]
    for name in names:
        require_file(directory / name)
    return [directory / name for name in names]


def check_apk_files(directory: Path, files: dict[str, Path], arch: str) -> None:
    # APK filenames omit the architecture. Inspect the packages in the build
    # container even for smoke builds and Snapshot, which lack a signed index.
    result = subprocess.run([
        "docker", "run", "--rm", "--entrypoint", "/builder/staging_dir/host/bin/apk",
        "-v", f"{directory.resolve()}:/feed:ro", "sdk", "adbdump", "--format", "json",
        *(f"/feed/{path.name}" for path in files.values()),
    ], check=True, stdout=subprocess.PIPE, text=True)
    # adbdump emits one JSON document per input file, in command-line order.
    decoder = json.JSONDecoder()
    remaining = result.stdout.strip()
    for name, path in files.items():
        data, end = decoder.raw_decode(remaining)
        remaining = remaining[end:].lstrip()
        info = data.get("info") if isinstance(data, dict) else None
        if not isinstance(info, dict) or info.get("name") != name or path.name != f"{name}-{info.get('version')}.apk":
            raise ValueError(f"APK metadata does not match {path.name}")
        check_architecture(name, info.get("arch"), arch)
    if remaining:
        raise ValueError("Unexpected output from apk adbdump")


def prepare(directory: Path, sdk: dict, target: str, *, require_index: bool, signed: bool,
            inspect_apk: bool = False) -> None:
    # Architectures can contain dashes. Strip the entire known SDK suffix.
    arch = target.removesuffix("-" + sdk["version"])
    if not arch or arch == target:
        raise ValueError(f"Build target {target} does not match SDK {sdk['version']}")
    files = package_files(directory, sdk, arch)
    if require_index or signed:
        index_files(directory, sdk, signed)
    ipk = sdk["package_format"] == "ipk"
    if not ipk and inspect_apk:
        check_apk_files(directory, files, arch)
    command = "opkg install" if ipk else "apk add --allow-untrusted"

    def install(*names: str) -> str:
        return " ".join([command, *(f"/tmp/{files[name].name}" for name in (*names, *PACKAGES[2:]))])

    package_versions = versions()
    values = {
        "BUILD_TARGET": target,
        "EASYTIER_VERSION": package_versions["easytier"],
        "LUCI_APP_VERSION": package_versions["luci-app-easytier"],
        "PACKAGE_EXTENSION": sdk["package_format"],
        "PACKAGE_MANAGER": "opkg" if ipk else "apk",
        "INSTALL_STANDARD": install("easytier"),
        "INSTALL_NOWEB": install("easytier-noweb"),
        "INSTALL_LUCI_ONLY": install(),
    }
    guide = (ROOT / ".github/README_PACKAGE.md.in").read_text(encoding="utf-8")
    for key, value in values.items():
        guide = guide.replace("@" + key + "@", value)
    if "@" in guide:
        raise ValueError("Unresolved placeholder in package guide")
    (directory / "README_PACKAGE.md").write_text(guide, encoding="utf-8")


def main() -> None:
    data = load_manifest()
    validate_manifest(data)
    sdk = next((item for item in data["sdks"] if item["version"] == os.environ["SDK"]), None)
    if sdk is None:
        raise ValueError("Unsupported SDK")
    require = os.getenv("REQUIRE_PACKAGE_INDEX", "1")
    if require not in {"0", "1"}:
        raise ValueError("REQUIRE_PACKAGE_INDEX must be 0 or 1")
    target = os.environ["BUILD_TARGET"]
    if not target or not os.environ["PACKAGE_DIR"]:
        raise ValueError("BUILD_TARGET and PACKAGE_DIR must be set")
    prepare(Path(os.environ["PACKAGE_DIR"]), sdk, target,
            require_index=require == "1", signed=bool(os.getenv("RELEASE_TAG")),
            inspect_apk=os.getenv("CHECK_APK_ARCH") == "1")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError, subprocess.CalledProcessError) as error:
        raise SystemExit(f"Package preparation failed: {error}") from error
