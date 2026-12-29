"""Assemble stable OpenWrt feeds and independent copies for legacy paths."""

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
from scripts.build.targets import ROOT
from scripts.release import staged_directory
from scripts.release.package_index import validate_opkg


def assemble(artifacts: Path, site: Path) -> None:
    targets = release_targets(artifacts)
    with staged_directory(site) as staged:
        _write_site(targets, staged)


def _write_site(targets: list[tuple[Path, str, dict]], site: Path) -> None:
    (site / "keys").mkdir()
    (site / ".nojekyll").touch()
    for name in ("index.html", "keys/easytier-opkg.pub", "keys/easytier-apk.pem"):
        source = ROOT / ".github/pages" / name
        require_file(source)
        shutil.copyfile(source, site / name)

    for directory, arch, sdk in targets:
        if not sdk["stable"]:
            continue
        packages = release_packages(directory, sdk, arch)
        indexes = index_files(directory, sdk, signed=True)
        # Pages must serve the exact signed files at every URL without links.
        for path in [sdk["feed_path"], *sdk["feed_aliases"]]:
            destination = site / "feeds" / path / arch / "packages_ci"
            destination.mkdir(parents=True)
            for source in [*packages, *indexes]:
                shutil.copyfile(source, destination / source.name)
            if sdk["package_format"] == "ipk":
                validate_opkg(destination, arch)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("artifacts", type=Path)
    parser.add_argument("site", type=Path)
    args = parser.parse_args()
    assemble(args.artifacts, args.site)
    print(f"Assembled stable package feeds in {args.site}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, KeyError, ValueError, EOFError) as error:
        raise SystemExit(f"Feed assembly failed: {error}") from error
