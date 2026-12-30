#!/usr/bin/env python3

from __future__ import annotations

import copy
import re
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.build import targets as build_targets


class BuildTargetTests(unittest.TestCase):
    def setUp(self) -> None:
        self.manifest = build_targets.load_manifest()
        self.workflow = build_targets.RELEASE_WORKFLOW.read_text(encoding="utf-8")

    def test_dispatch_choices_match_release_manifest(self) -> None:
        build_targets.validate_manifest(self.manifest, self.workflow)

    def test_mismatched_dispatch_choice_is_rejected(self) -> None:
        broken_workflow = self.workflow.replace("          - x86_64", "          - not_a_target")
        with self.assertRaisesRegex(ValueError, "do not match"):
            build_targets.validate_manifest(self.manifest, broken_workflow)

    def test_release_matrix_has_expected_product(self) -> None:
        matrix = build_targets.build_matrix(self.manifest, "release")
        self.assertEqual(len(matrix), len(self.manifest["release_architectures"]) * len(self.manifest["sdks"]))
        formats = {sdk["version"]: sdk["package_format"] for sdk in self.manifest["sdks"]}
        self.assertTrue(all(item["package_format"] == formats[item["sdk"]] for item in matrix))

    def test_feed_directory_does_not_replace_sdk_in_matrix(self) -> None:
        matrix = build_targets.build_matrix(self.manifest, "release", "x86_64")
        self.assertEqual(
            [item["sdk"] for item in matrix],
            [sdk["version"] for sdk in self.manifest["sdks"]],
        )

    def test_only_one_build_per_stable_series_or_snapshot_is_allowed(self) -> None:
        for sdk in self.manifest["sdks"]:
            with self.subTest(sdk=sdk["version"]):
                manifest = copy.deepcopy(self.manifest)
                extra = sdk.copy()
                if sdk["stable"]:
                    extra["version"] = sdk["series"] + ".99"
                    extra["feed_path"] = sdk["series"]
                manifest["sdks"].append(extra)
                with self.assertRaisesRegex(ValueError, "duplicate SDK series"):
                    build_targets.validate_manifest(manifest)

    def test_duplicate_sdk_without_feed_metadata_still_reports_the_conflict(self) -> None:
        sdk = self.manifest["sdks"][1]
        extra = {k: v for k, v in sdk.items() if k not in ("series", "feed_path")}
        self.manifest["sdks"].append(extra)
        with self.assertRaisesRegex(ValueError, "duplicate SDK series .*series and feed_path"):
            build_targets.validate_manifest(self.manifest)

    def test_installation_commands_use_the_published_feed_paths(self) -> None:
        expected = {sdk["feed_path"] for sdk in self.manifest["sdks"] if sdk["stable"]}
        for name in ("docs/installation.md", "docs/en/installation.md"):
            with self.subTest(name=name):
                text = (build_targets.ROOT / name).read_text(encoding="utf-8")
                paths = re.findall(r"\$FEED_BASE/feeds/([^/]+)/\$ARCH/packages_ci", text)
                self.assertCountEqual(paths, expected)

    def test_series_must_match_a_pinned_sdk(self) -> None:
        for fields in ({"series": "25.12"}, {"version": "24.10"}, {"version": "24.10.latest"},
                       {"version": "24.10.9-rc1"}, {"stable": False}):
            with self.subTest(fields=fields):
                manifest = copy.deepcopy(self.manifest)
                manifest["sdks"][0].update(fields)
                with self.assertRaisesRegex(ValueError, "SDK"):
                    build_targets.validate_manifest(manifest)

    def test_new_series_can_start_with_series_feed_path(self) -> None:
        self.manifest["sdks"].append(dict(self.manifest["sdks"][1], series="26.06",
                                           version="26.06.0", feed_path="26.06"))
        build_targets.validate_manifest(self.manifest)

    def test_stable_sdk_requires_explicit_series_and_feed(self) -> None:
        for field in ("series", "feed_path"):
            with self.subTest(field=field):
                manifest = copy.deepcopy(self.manifest)
                del manifest["sdks"][0][field]
                with self.assertRaisesRegex(ValueError, "series|feed"):
                    build_targets.validate_manifest(manifest)

    def test_unsafe_and_cross_series_feed_paths_are_rejected(self) -> None:
        for path in ("", ".", "..", "../24.10", "/24.10", "24.10/other", "24x10", "25.12", "25.12.5", None):
            with self.subTest(path=path):
                manifest = copy.deepcopy(self.manifest)
                manifest["sdks"][0]["feed_path"] = path
                with self.assertRaisesRegex(ValueError, "invalid feed path"):
                    build_targets.validate_manifest(manifest)

    def test_aliases_cannot_duplicate_the_entire_feed(self) -> None:
        self.manifest["sdks"][0]["feed_aliases"] = ["24.10"]
        with self.assertRaisesRegex(ValueError, "feed_aliases"):
            build_targets.validate_manifest(self.manifest)

    def test_unstable_sdk_cannot_publish_stable_feeds(self) -> None:
        for field, value in (("feed_path", "SNAPSHOT"), ("series", "25.12"), ("stable", True)):
            with self.subTest(field=field):
                manifest = copy.deepcopy(self.manifest)
                manifest["sdks"][-1][field] = value
                with self.assertRaisesRegex(ValueError, "SNAPSHOT"):
                    build_targets.validate_manifest(manifest)

    def test_pr_matrix_contains_eight_architectures_for_each_sdk(self) -> None:
        matrix = build_targets.build_matrix(self.manifest, "pr-priority") + build_targets.build_matrix(
            self.manifest, "pr-remaining"
        )
        self.assertEqual(len(matrix), len(self.manifest["pr_smoke_architectures"]) * len(self.manifest["sdks"]))

    def test_unknown_release_architecture_is_rejected(self) -> None:
        with self.assertRaisesRegex(ValueError, "unsupported architecture"):
            build_targets.build_matrix(self.manifest, "release", "unknown")


class PullRequestScopeTests(unittest.TestCase):
    base = "a" * 40
    head = "b" * 40

    def scope_for_diff(self, output: bytes, status: int = 0, stderr: bytes = b"") -> str:
        result = subprocess.CompletedProcess([], status, output, stderr)
        with patch("subprocess.run", return_value=result):
            return build_targets.pr_scope(self.base, self.head)

    def test_known_paths_use_the_smallest_sufficient_matrix(self) -> None:
        for paths, expected in (
            (b"README.md\0README_EN.md\0DEVELOPMENT.md\0DEVELOPMENT_EN.md\0", "checks"),
            (b"tests/runtime/service.test.sh\0docs/en/a\nb.md\0", "checks"),
            (b"luci-app-easytier/htdocs/page.js\0tests/luci/page.test.mjs\0", "priority"),
            (b"docs/usage.md\0luci-app-easytier/root/etc/init.d/easytier\0", "priority"),
            (b"luci-app-easytier/po/zh_Hans/easytier.po\0", "priority"),
        ):
            with self.subTest(paths=paths):
                self.assertEqual(self.scope_for_diff(paths), expected)

    def test_any_unknown_or_build_path_requires_full_matrix(self) -> None:
        for path in ("version.mk", "easytier/common.mk", "easytier-noweb/Makefile", "luci-app-easytier/Makefile",
                     ".github/workflows/pr-smoke.yml", "config/build-targets.json", "scripts/build/targets.py",
                     "docs-new/foo", "tests.mk", "luci-app-easytier/po.mk", "other.md"):
            paths = f"luci-app-easytier/htdocs/page.js\0{path}\0README.md\0"
            with self.subTest(path=path):
                self.assertEqual(self.scope_for_diff(paths.encode()), "full")

    def test_missing_or_ambiguous_diff_uses_full_matrix(self) -> None:
        self.assertEqual(self.scope_for_diff(b""), "full")
        self.assertEqual(self.scope_for_diff(b"README.md\0", status=1), "full")
        self.assertEqual(self.scope_for_diff(b"README.md\0", stderr=b"warning"), "full")
        self.assertEqual(self.scope_for_diff(b"docs/truncated"), "full")
        self.assertEqual(self.scope_for_diff(b"tests/\xff\0"), "full")
        for failure in (FileNotFoundError(), subprocess.TimeoutExpired("git", 30)):
            with self.subTest(failure=failure), patch("subprocess.run", side_effect=failure):
                self.assertEqual(build_targets.pr_scope(self.base, self.head), "full")

    def test_invalid_revisions_do_not_reach_git(self) -> None:
        with patch("subprocess.run") as run:
            self.assertEqual(build_targets.pr_scope("--help", self.head), "full")
            self.assertEqual(build_targets.pr_scope(self.base, "abc123"), "full")
            run.assert_not_called()

    def test_cli_compares_entire_pr_and_preserves_rename_source(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "github-output"
            args = ["targets", "pr-scope", "--base", self.base, "--head", self.head, "--github-output", str(output)]
            result = subprocess.CompletedProcess([], 0, b"docs/new.md\0easytier/Makefile\0", b"")
            with patch("sys.argv", args), patch("subprocess.run", return_value=result) as run, patch("builtins.print"):
                self.assertEqual(build_targets.main(), 0)
            self.assertEqual(run.call_args.args[0], [
                "git", "diff", "--no-renames", "-z", "--name-only", f"{self.base}...{self.head}", "--",
            ])
            self.assertEqual(output.read_text(encoding="utf-8"), "scope=full\n")


if __name__ == "__main__":
    unittest.main()
