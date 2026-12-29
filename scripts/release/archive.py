"""Package a complete SDK matrix as release ZIPs and SHA256SUMS."""

from __future__ import annotations

import hashlib
import os
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from scripts.build.artifacts import release_packages, release_targets, require_file, versions
from scripts.release import staged_directory
from scripts.release.validate import TAG_PATTERN


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while chunk := stream.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def archive(artifacts: Path, output: Path, tag: str, expected: int) -> None:
    if not TAG_PATTERN.fullmatch(tag) or tag.removeprefix("v") != versions()["luci-app-easytier"]:
        raise ValueError("Invalid release tag or package version mismatch")
    targets = release_targets(artifacts)
    if len(targets) != expected:
        raise ValueError(f"Expected {expected} build artifacts, found {len(targets)}")
    with staged_directory(output) as staged:
        _write_archives(targets, staged, tag)


def _write_archives(targets: list[tuple[Path, str, dict]], output: Path, tag: str) -> None:
    hashes = {}
    for directory, arch, sdk in targets:
        packages = release_packages(directory, sdk, arch)
        guide = directory / "README_PACKAGE.md"
        require_file(guide)
        path = output / f"EasyTier-{tag}-{directory.name}.zip"
        with ZipFile(path, "x", ZIP_DEFLATED) as bundle:
            for source in [*packages, guide]:
                bundle.write(source, source.name)
        with ZipFile(path) as bundle:
            if set(bundle.namelist()) != {guide.name, *(p.name for p in packages)} or bundle.testzip():
                raise ValueError(f"Archive verification failed for {path.name}")
        hashes[path.name] = sha256(path)
    (output / "SHA256SUMS").write_text("".join(
        f"{hashes[name]}  ./{name}\n" for name in sorted(hashes)
    ), encoding="utf-8")


if __name__ == "__main__":
    try:
        archive(Path("artifacts"), Path("release"), os.environ["RELEASE_TAG"],
                int(os.environ["EXPECTED_ARTIFACT_COUNT"]))
    except (ValueError, KeyError, OSError) as error:
        raise SystemExit(f"Archive creation failed: {error}") from error
