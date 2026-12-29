"""Publish one signed feed per stable OpenWrt series."""

from __future__ import annotations

import argparse
import shutil
from pathlib import Path

from scripts.build.artifacts import (
    index_files,
    release_packages,
    release_targets,
    require_file,
)
from scripts.build.targets import ROOT, sdk_summary
from scripts.release import staged_directory
from scripts.release.package_index import validate_opkg


def assemble(artifacts: Path, site: Path) -> None:
    targets = release_targets(artifacts)
    with staged_directory(site) as staged:
        _write_site(targets, staged)


def _write_site(targets: list[tuple[Path, str, dict]], site: Path) -> None:
    (site / "keys").mkdir()
    (site / ".nojekyll").touch()
    pages = ROOT / ".github/pages"
    for name in ("keys/easytier-opkg.pub", "keys/easytier-apk.pem"):
        source = pages / name
        require_file(source)
        shutil.copyfile(source, site / name)

    stable = {}
    for directory, arch, sdk in targets:
        if not sdk["stable"]:
            continue
        stable[sdk["series"]] = sdk
        packages = release_packages(directory, sdk, arch)
        indexes = index_files(directory, sdk, signed=True)
        destination = site / "feeds" / sdk["feed_path"] / arch / "packages_ci"
        destination.mkdir(parents=True)
        for source in [*packages, *indexes]:
            shutil.copyfile(source, destination / source.name)
        if sdk["package_format"] == "ipk":
            validate_opkg(destination, arch)

    require_file(pages / "index.html")
    template = (pages / "index.html").read_text(encoding="utf-8")
    page = template.replace("@STABLE_SDKS@", sdk_summary(stable.values()))
    (site / "index.html").write_text(page, encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("artifacts", type=Path)
    parser.add_argument("site", type=Path)
    args = parser.parse_args()
    assemble(args.artifacts, args.site)
    size = sum(path.stat().st_size for path in args.site.rglob("*") if path.is_file())
    print(f"Assembled stable package feeds in {args.site} ({size:,} bytes)")
    if size > 1_000_000_000:
        print("::warning::Feed site exceeds the 1 GB GitHub Pages size limit.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyError, ValueError, EOFError) as error:
        raise SystemExit(f"Feed assembly failed: {error}") from error
