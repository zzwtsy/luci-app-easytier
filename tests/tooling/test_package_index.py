"""Check index contents independently of the SDK's signature verification."""

import gzip
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from scripts.build.artifacts import PACKAGES
from scripts.build.targets import ROOT, load_manifest
from scripts.release.package_index import validate_apk, validate_opkg


class PackageIndexTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="easytier-index-")
        self.addCleanup(temporary.cleanup)
        self.feed = Path(temporary.name) / "packages_ci"
        self.feed.mkdir()
        self.records = []
        self.adbdump = {"packages": []}
        for name in PACKAGES:
            content = name.encode()
            arch = "all" if name.startswith("luci-") else "x86_64"
            ipk = f"{name}_1.0-r1_{arch}.ipk"
            (self.feed / ipk).write_bytes(content)
            self.records.append({
                "Package": name, "Filename": "./" + ipk, "Architecture": arch,
                "Size": str(len(content)), "SHA256sum": hashlib.sha256(content).hexdigest(),
            })
            (self.feed / f"{name}-1.0-r1.apk").write_bytes(content)
            self.adbdump["packages"].append({
                "name": name, "version": "1.0-r1", "file-size": len(content),
                "arch": "noarch" if arch == "all" else arch,
                "hashes": "opaque APK identity",
            })
        self.write_index()

    def write_index(self):
        records = ["\n".join(f"{key}: {value}" for key, value in fields.items()) for fields in self.records]
        (self.feed / "Packages.gz").write_bytes(gzip.compress("\n\n".join(records).encode()))

    def test_both_cli_modes_accept_the_expected_index_format(self):
        for mode, payload in (("opkg", ""), ("apk", json.dumps(self.adbdump))):
            with self.subTest(mode=mode):
                result = subprocess.run(
                    [sys.executable, "-m", "scripts.release.package_index", mode, str(self.feed)],
                    input=payload, text=True, capture_output=True, timeout=10,
                )
                self.assertEqual(result.returncode, 0, result.stderr)

    def test_sdk_wrapper_stops_on_signature_failure_and_checks_files_after_success(self):
        # No SDK or signing key is used. Stand in for the container boundary
        # and check the exit status before the host parses any package records.
        work = self.feed.parent
        docker = work / "docker"
        docker.write_text("""#!/bin/sh
case "$*" in
    *"usign -V"*|*"apk --keys-dir /keys verify"*) exit "$VERIFY_STATUS" ;;
    *"apk adbdump"*) printf '%s' "$APK_DUMP" ;;
    *) exit 99 ;;
esac
""")
        docker.chmod(0o755)
        for index in ("Packages", "Packages.sig", "packages.adb"):
            (self.feed / index).write_bytes(b"fixture")
        script = ROOT / ".github/scripts/verify-package-index.sh"
        for sdk in load_manifest()["sdks"]:
            if not sdk["stable"]:
                continue
            env = dict(os.environ, PATH=f"{work}:{os.environ['PATH']}", PACKAGE_DIR=self.feed.name,
                       SDK=sdk["version"], APK_DUMP=json.dumps(self.adbdump), PACKAGE_ARCH="x86_64")
            for status in ("17", "0"):
                result = subprocess.run(["bash", script], cwd=work, capture_output=True, timeout=10,
                                        env=dict(env, VERIFY_STATUS=status))
                self.assertEqual(result.returncode, int(status), result.stderr)
            result = subprocess.run(["bash", script], cwd=work, capture_output=True, timeout=10,
                                    env=dict(env, VERIFY_STATUS="0", PACKAGE_ARCH="arm_cortex-a7"))
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"architecture mismatch", result.stderr)
            package = next(self.feed.glob("*." + sdk["package_format"]))
            original = package.read_bytes()
            package.write_bytes(b"")
            result = subprocess.run(["bash", script], cwd=work, capture_output=True, timeout=10,
                                    env=dict(env, VERIFY_STATUS="0"))
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"Package size mismatch", result.stderr)
            package.write_bytes(original)

    def test_indexes_reject_missing_generic_or_wrong_core_architecture(self):
        for record, entry in zip(self.records, self.adbdump["packages"]):
            if record["Package"] not in ("easytier", "easytier-noweb"):
                continue
            for actual in ("arm_cortex-a7", "all", "noarch", None):
                with self.subTest(name=record["Package"], actual=actual):
                    if actual:
                        record["Architecture"] = entry["arch"] = actual
                    else:
                        del record["Architecture"], entry["arch"]
                    self.write_index()
                    with self.assertRaisesRegex(ValueError, "architecture mismatch"):
                        validate_opkg(self.feed, "x86_64")
                    with self.assertRaisesRegex(ValueError, "architecture mismatch"):
                        validate_apk(self.feed, self.adbdump, "x86_64")
            record["Architecture"] = entry["arch"] = "x86_64"

    def test_opkg_rejects_filename_disagreeing_with_architecture_field(self):
        record = self.records[0]
        source = self.feed / record["Filename"]
        record["Filename"] = source.name.replace("_x86_64", "_arm_cortex-a7")
        source.rename(self.feed / record["Filename"])
        self.write_index()
        with self.assertRaisesRegex(ValueError, "IPK filename"):
            validate_opkg(self.feed, "x86_64")

    def test_required_records_cannot_be_satisfied_by_noweb_alone(self):
        self.records.pop(0)
        self.write_index()
        self.adbdump["packages"].pop(0)
        with self.assertRaisesRegex(ValueError, "missing package records: easytier$"):
            validate_opkg(self.feed)
        with self.assertRaisesRegex(ValueError, "missing package records: easytier$"):
            validate_apk(self.feed, self.adbdump)

    def test_opkg_rejects_same_size_corruption_and_missing_digest(self):
        package = self.feed / self.records[0]["Filename"]
        original = package.read_bytes()
        package.write_bytes(b"!" + original[1:])
        with self.assertRaisesRegex(ValueError, "Package SHA256 mismatch"):
            validate_opkg(self.feed)
        package.write_bytes(original)
        del self.records[0]["SHA256sum"]
        self.write_index()
        with self.assertRaisesRegex(ValueError, "Package SHA256 mismatch"):
            validate_opkg(self.feed)

    def test_opkg_checks_the_record_name_against_the_referenced_package(self):
        self.records[0] = {**self.records[1], "Package": self.records[0]["Package"]}
        self.write_index()
        with self.assertRaisesRegex(ValueError, "Package name mismatch"):
            validate_opkg(self.feed)

    def test_opkg_description_cannot_override_a_field(self):
        self.records[0]["Description"] = "Multiple lines\n Filename: missing.ipk\n Size: 0"
        self.write_index()
        validate_opkg(self.feed)

    def test_sizes_are_checked_for_both_formats(self):
        self.records[0]["Size"] = "999"
        self.write_index()
        self.adbdump["packages"][0]["file-size"] = 999
        with self.assertRaisesRegex(ValueError, "Package size mismatch"):
            validate_opkg(self.feed)
        with self.assertRaisesRegex(ValueError, "Package size mismatch"):
            validate_apk(self.feed, self.adbdump)

    def test_opkg_refuses_missing_files_absolute_paths_traversal_and_symlinks(self):
        package = self.feed / self.records[0]["Filename"]
        outside = package.rename(self.feed.parent / package.name)
        package.symlink_to(outside)
        for filename in ("missing.ipk", str(outside), "../" + package.name, package.name):
            with self.subTest(filename=filename):
                self.records[0]["Filename"] = filename
                self.write_index()
                with self.assertRaisesRegex(ValueError, "missing or unsafe"):
                    validate_opkg(self.feed)

    def test_apk_refuses_unsafe_paths_even_for_extra_records(self):
        (self.feed.parent / "extra-1.apk").write_bytes(b"x")
        self.adbdump["packages"].append({"name": "../extra", "version": "1", "file-size": 1})
        with self.assertRaisesRegex(ValueError, "missing or unsafe"):
            validate_apk(self.feed, self.adbdump)

    def test_apk_rejects_invalid_adbdump_shapes(self):
        for data in (None, {}, {"packages": {}}, {"packages": [None]}, {"packages": [{"name": "easytier"}]}):
            with self.subTest(data=data), self.assertRaises(ValueError):
                validate_apk(self.feed, data)
