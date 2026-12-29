"""Exercise the real shell entry points with a tiny independent repository."""

import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


class CheckRunnerTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for directory in ("luci-app-easytier/root/usr/libexec/easytier", "tests",
                          ".github/scripts", ".github/actions/build"):
            (self.root / directory).mkdir(parents=True)
        for name in ("scripts/check.sh", "scripts/checks/static.sh"):
            path = self.root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, path)

        # Discovery tests must work without installing the optional lint toolchain.
        for tool in ("eslint", "shellcheck", "msgfmt", "xgettext"):
            (self.root / tool).symlink_to(shutil.which("true"))

    def run_check(self, group):
        return subprocess.run(["bash", "scripts/check.sh", group], cwd=self.root,
                              capture_output=True, text=True, timeout=15,
                              env={**os.environ, "PATH": f"{self.root}:{os.environ['PATH']}"})

    def test_enumeration_error_and_empty_output_stop_before_lint(self):
        for code in (0, 2):
            with self.subTest(exit_code=code):
                rg = self.root / "rg"
                rg.write_text(f"#!/bin/sh\nexit {code}\n")
                rg.chmod(0o755)
                result = self.run_check("lint")
                self.assertNotEqual(result.returncode, 0)
                self.assertRegex(result.stderr, "Failed to enumerate Shell|No Shell files")

    def test_empty_group_fails(self):
        result = self.run_check("luci")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("No tests found", result.stderr)

    def test_tests_outside_registered_groups_fail_before_execution(self):
        for name in ("old.sh", "release/extra.test.mjs", "integration/sub/extra.test.sh",
                     "misspelled/test_contract.py"):
            with self.subTest(name=name):
                path = self.root / "tests" / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.touch()
                result = self.run_check("test")
                path.unlink()
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(f"Move tests/{name} to a test group", result.stderr)

    def test_composite_action_scripts_are_linted(self):
        path = self.root / ".github/actions/build/probe.sh"
        path.write_text("#!/bin/bash\nif then\n")
        result = self.run_check("lint")
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(".github/actions/build/probe.sh", result.stderr)

    def test_entry_points_need_an_executable_bit_and_shebang(self):
        for name, mode, source in (
            (".github/scripts/build.sh", 0o644, "#!/bin/sh\n"),
            ("luci-app-easytier/root/usr/libexec/easytier/rpc", 0o755, "exit 0\n"),
        ):
            with self.subTest(name=name):
                path = self.root / name
                path.write_text(source)
                path.chmod(mode)
                result = self.run_check("lint")
                path.unlink()
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(f"shebang: {name}", result.stderr)

    def test_failing_new_file_is_discovered_and_propagated(self):
        for group, name, source in (
            ("luci", "extra.test.mjs", 'throw Error("probe");'),
            ("runtime", "extra.test.sh", "echo probe >&2\nexit 1"),
            ("tooling", "test_extra.py", 'raise RuntimeError("probe")'),
        ):
            directory = self.root / "tests" / group
            directory.mkdir(parents=True)
            (directory.parent / "__init__.py").touch()
            (directory / "__init__.py").touch()
            (directory / name).write_text(source)
            with self.subTest(name=name):
                result = self.run_check(group)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("probe", result.stderr)
