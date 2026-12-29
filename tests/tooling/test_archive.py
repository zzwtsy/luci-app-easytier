import hashlib
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from scripts.build.artifacts import prepare, versions
from scripts.build.targets import load_manifest
from scripts.release.archive import archive


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.artifacts = self.root / "artifacts"
        self.output = self.root / "release"
        self.names = {}
        manifest = load_manifest()
        package_versions = versions()
        self.tag = "v" + package_versions["luci-app-easytier"]
        for arch in manifest["release_architectures"]:
            for sdk in manifest["sdks"]:
                target = f"{arch}-{sdk['version']}"
                directory = self.artifacts / target
                directory.mkdir(parents=True)
                expected = set()
                for name, version in package_versions.items():
                    suffix = f"-r1_{arch}.ipk" if sdk["package_format"] == "ipk" else "-r1.apk"
                    filename = f"{name}{sdk['package_separator']}{version}{suffix}"
                    (directory / filename).write_text(name)
                    expected.add(filename)
                extra = f"luci-i18n-easytier-fr{sdk['package_separator']}1.0{suffix}"
                (directory / extra).write_text("optional translation")
                expected.add(extra)
                (directory / "packages.adb").write_text("not part of the release zip")
                prepare(directory, sdk, target, require_index=False, signed=False)
                self.names[f"EasyTier-{self.tag}-{target}.zip"] = expected | {"README_PACKAGE.md"}

    def build(self):
        archive(self.artifacts, self.output, self.tag, len(self.names))

    def test_all_archives_are_flat_complete_and_match_the_checksum_list(self):
        self.build()
        files = {p.name for p in self.output.iterdir()}
        self.assertEqual(files, self.names.keys() | {"SHA256SUMS"})
        lines = []
        for name in sorted(self.names):
            path = self.output / name
            with ZipFile(path) as bundle:
                self.assertCountEqual(bundle.namelist(), self.names[name])
            lines.append(f"{hashlib.sha256(path.read_bytes()).hexdigest()}  ./{name}")
        self.assertEqual((self.output / "SHA256SUMS").read_text().splitlines(), lines)

    def test_same_count_with_an_unknown_target_fails(self):
        next(self.artifacts.iterdir()).rename(self.artifacts / "unknown-SNAPSHOT")
        with self.assertRaisesRegex(ValueError, "Missing artifact directory"):
            self.build()

    def test_missing_snapshot_standard_core_is_rejected(self):
        next(self.artifacts.glob("*-SNAPSHOT/easytier-[0-9]*.apk")).unlink()
        with self.assertRaisesRegex(ValueError, "Missing easytier package"):
            self.build()
        self.assertFalse(self.output.exists())

    def test_late_architecture_mismatch_cleans_up_and_allows_retry(self):
        package = next(self.artifacts.glob("x86_64-*/easytier-noweb_*.ipk"))
        wrong = package.rename(package.with_name(package.name.replace("_x86_64", "_arm_cortex-a7")))
        with self.assertRaisesRegex(ValueError, "architecture mismatch for easytier-noweb"):
            self.build()
        self.assertEqual(list(self.root.iterdir()), [self.artifacts])
        wrong.rename(package)
        self.build()
        self.assertEqual({p.name for p in self.output.iterdir()}, self.names.keys() | {"SHA256SUMS"})

    def test_existing_output_is_never_replaced(self):
        self.output.mkdir()
        with self.assertRaises(FileExistsError):
            self.build()
        self.assertEqual(list(self.output.iterdir()), [])

    def test_missing_guide_is_rejected(self):
        next(self.artifacts.glob("*/README_PACKAGE.md")).unlink()
        with self.assertRaisesRegex(ValueError, "Missing README_PACKAGE"):
            self.build()

    def test_invalid_release_inputs_are_rejected_before_packaging(self):
        with self.assertRaisesRegex(ValueError, "Expected"):
            archive(self.artifacts, self.output, self.tag, 1)
        self.tag = "../other"
        with self.assertRaisesRegex(ValueError, "Invalid release tag"):
            self.build()
        self.assertFalse(self.output.exists())
