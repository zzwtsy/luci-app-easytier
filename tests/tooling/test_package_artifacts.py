import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts.build import artifacts
from scripts.build.targets import load_manifest


class PackageArtifactsTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.sdks = load_manifest()["sdks"]
        self.apk = next(sdk for sdk in self.sdks if sdk["package_format"] == "apk")

    def packages(self, sdk):
        directory = self.root / sdk["version"]
        directory.mkdir()
        files = {}
        for name, version in artifacts.versions().items():
            revision = "" if name.startswith("luci-i18n") else "-r1"
            arch = "_all" if name.startswith("luci-") else "_x86_64"
            suffix = arch + ".ipk" if sdk["package_format"] == "ipk" else ".apk"
            files[name] = directory / f"{name}{sdk['package_separator']}{version}{revision}{suffix}"
            files[name].write_bytes(b"package")
        return directory, files

    def test_guide_names_only_the_selected_core(self):
        for sdk in self.sdks:
            with self.subTest(sdk=sdk["version"]):
                directory, files = self.packages(sdk)
                artifacts.prepare(directory, sdk, f"x86_64-{sdk['version']}", require_index=False, signed=False)
                guide = (directory / "README_PACKAGE.md").read_text(encoding="utf-8")
                commands = [line.split() for line in guide.splitlines() if line.startswith("    ")]
                self.assertEqual(len(commands), 3)
                for command, core in zip(commands, [["easytier"], ["easytier-noweb"], []]):
                    expected = [*core, "luci-app-easytier", "luci-i18n-easytier-zh-cn"]
                    self.assertEqual([s for s in command if s.startswith("/tmp/")],
                                     [f"/tmp/{files[name].name}" for name in expected])

    def test_relative_output_from_outside_repo(self):
        directory, _ = self.packages(self.apk)
        sdk = self.apk["version"]
        env = dict(os.environ, PACKAGE_DIR=directory.name, SDK=sdk, BUILD_TARGET=f"x86_64-{sdk}",
                   REQUIRE_PACKAGE_INDEX="0", RELEASE_TAG="")
        subprocess.run([artifacts.ROOT / ".github/scripts/prepare-package-artifacts.sh"],
                       cwd=self.root, env=env, check=True, timeout=10)
        self.assertTrue((directory / "README_PACKAGE.md").is_file())

    def test_install_and_rollback_examples_select_standard_core_and_luci(self):
        # Release ZIPs contain both core variants. A broad glob can install both.
        guides = (
            ("README.md", "/tmp/", "opkg install"),
            ("README_EN.md", "/tmp/", "opkg install"),
            ("docs/upgrade.md", "./", "opkg --force-downgrade install"),
            ("docs/en/upgrade.md", "./", "opkg --force-downgrade install"),
        )
        for sdk in self.sdks:
            directory, files = self.packages(sdk)
            for guide, prefix, opkg in guides:
                with self.subTest(guide=guide, sdk=sdk["version"]):
                    command = opkg if sdk["package_format"] == "ipk" else "apk add --allow-untrusted"
                    lines = (artifacts.ROOT / guide).read_text(encoding="utf-8").splitlines()
                    examples = [line.removeprefix(command + " ") for line in lines if line.startswith(command + " ")]
                    self.assertTrue(examples, f"Missing {command} example")
                    for example in examples:
                        args = example.split()
                        self.assertEqual([prefix + Path(arg).name for arg in args], args)
                        matches = [path for arg in args for path in directory.glob(Path(arg).name)]
                        self.assertCountEqual(matches, [files["easytier"], files["luci-app-easytier"]])

    def test_noweb_alone_never_satisfies_standard_core(self):
        directory, files = self.packages(self.apk)
        files["easytier"].unlink()
        with self.assertRaisesRegex(ValueError, "Missing easytier package"):
            artifacts.package_files(directory, self.apk)

    def test_snapshot_checks_apk_metadata_without_an_index(self):
        sdk = next(item for item in self.sdks if item["version"] == "SNAPSHOT")
        directory, files = self.packages(sdk)
        docker = self.root / "docker"
        docker.write_text("""#!/bin/sh
case "$*" in
    *"/feed:ro sdk adbdump --format json /feed/easytier-"*) printf '%s' "$APK_DUMP" ;;
    *) exit 99 ;;
esac
""")
        docker.chmod(0o755)
        env = dict(os.environ, PATH=f"{self.root}:{os.environ['PATH']}", PACKAGE_DIR=str(directory),
                   SDK=sdk["version"], BUILD_TARGET="x86_64-SNAPSHOT", REQUIRE_PACKAGE_INDEX="0",
                   CHECK_APK_ARCH="1", RELEASE_TAG="")
        records = [dict(name=name, version=path.name[len(name)+1:-4],
                        arch="noarch" if name.startswith("luci-") else "x86_64")
                   for name, path in files.items()]
        for fault in ("foreign", "missing", "renamed", "truncated", "extra", None):
            with self.subTest(fault=fault):
                packages = [dict(info=record.copy()) for record in records]
                if fault == "foreign":
                    packages[1]["info"]["arch"] = "arm_cortex-a7"
                elif fault == "missing":
                    del packages[0]["info"]["arch"]
                elif fault == "renamed":
                    packages[0]["info"]["version"] = "0.0-r1"
                elif fault == "truncated":
                    packages.pop()
                elif fault == "extra":
                    packages.append(packages[0])
                env["APK_DUMP"] = "\n".join(map(json.dumps, packages))
                result = subprocess.run([artifacts.ROOT / ".github/scripts/prepare-package-artifacts.sh"],
                                        env=env, cwd=self.root, capture_output=True, timeout=10)
                self.assertEqual(result.returncode == 0, fault is None, result.stderr)
                self.assertEqual((directory / "README_PACKAGE.md").exists(), fault is None)

    def test_ipk_core_architecture_must_be_present_and_match_the_build_target(self):
        sdk = next(sdk for sdk in self.sdks if sdk["package_format"] == "ipk")
        target = f"x86_64-{sdk['version']}"
        directory, files = self.packages(sdk)
        for name in ("easytier", "easytier-noweb"):
            path = files[name]
            for suffix in ("_arm_cortex-a7_neon-vfpv4", "_all", "_noarch", ""):
                with self.subTest(name=name, suffix=suffix):
                    wrong = path.rename(path.with_name(path.name.replace("_x86_64", suffix)))
                    with self.assertRaisesRegex(ValueError, "architecture"):
                        artifacts.prepare(directory, sdk, target, require_index=False, signed=False)
                    self.assertFalse((directory / "README_PACKAGE.md").exists())
                    wrong.rename(path)

    def test_build_target_requires_a_nonempty_architecture_and_matching_sdk_version(self):
        directory, _ = self.packages(self.apk)
        for target in (f"-{self.apk['version']}", "x86_64-other-version"):
            with self.subTest(target=target), self.assertRaisesRegex(ValueError, "does not match SDK"):
                artifacts.prepare(directory, self.apk, target, require_index=False, signed=False)

    def test_rejects_version_prefix_and_duplicate_revisions(self):
        for sdk in self.sdks:
            directory, files = self.packages(sdk)
            for name, path in files.items():
                with self.subTest(sdk=sdk["version"], name=name):
                    version = artifacts.versions()[name]
                    wrong = path.with_name(path.name.replace(version, version + "0"))
                    path.rename(wrong)
                    with self.assertRaisesRegex(ValueError, "wrong version"):
                        artifacts.package_files(directory, sdk)
                    wrong.rename(path)
            duplicate = files["easytier"].name.replace("-r1", "-r2")
            (directory / duplicate).write_bytes(b"other")
            with self.assertRaisesRegex(ValueError, "ambiguous"):
                artifacts.package_files(directory, sdk)

    def test_release_requires_signed_indexes_even_if_smoke_mode_is_set(self):
        for sdk in self.sdks:
            directory, _ = self.packages(sdk)
            for name in ("Packages", "Packages.gz"):
                (directory / name).write_bytes(b"index")
            with self.assertRaisesRegex(ValueError, r"Packages\.sig|packages\.adb"):
                artifacts.prepare(directory, sdk, f"x86_64-{sdk['version']}", require_index=False, signed=True)
