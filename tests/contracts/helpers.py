"""Run the installed dispatchers in a fresh sandbox for each test."""

import re
import subprocess
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1] / "luci-app-easytier/root"
HELPERS = ROOT / "usr/libexec/easytier"


def case_labels(script, variable):
    # Check the exact set of branches too. Exercising a handful of unknown
    # requests alone would miss a new operation not used by LuCI.
    source = (HELPERS / script).read_text(encoding="utf-8")
    blocks = re.findall(rf'case "\${variable}" in(.*?)\besac\b', source, re.DOTALL)
    if not blocks:
        raise AssertionError(f"Missing {script} dispatch for ${variable}")
    # Both scripts dispatch on $1 last. The RPC also inspects $1 inside interface_name.
    block = re.sub(r"^\s*#.*$", "", blocks[-1], flags=re.MULTILINE)
    return [branch.partition(")")[0].strip() for branch in block.split(";;") if branch.strip()]


class HelperTestCase(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="easytier-contract-", dir="/tmp")
        self.addCleanup(temporary.cleanup)
        self.work = Path(temporary.name)
        self.db = self.work / "db"
        self.core = self.work / "easytier-core"
        self.cli = self.work / "easytier-cli"
        self.web = self.work / "easytier-web"
        for script in ("rpc", "manage"):
            source = (HELPERS / script).read_text(encoding="utf-8")
            source = source.replace(". /usr/share/libubox/jshn.sh", '. "./stubs.sh"')
            source = source.replace(". /usr/share/easytier/manage-upload.sh", '. "./upload.sh"')
            source = source.replace("/sys/class/net/", f"{self.work}/net/")
            source = source.replace("/etc/easytier", str(self.db))
            (self.work / script).write_text(source, encoding="utf-8")
        for stub in ("stubs.sh", "upload.sh"):
            (self.work / stub).write_bytes((HERE / stub).read_bytes())

    def call(self, script, *args, expected=0, **config):
        result = subprocess.run(
            ["/bin/sh", script, *args], check=False, cwd=self.work, timeout=5,
            env={"PATH": str(self.work / "no-commands"), **config}, capture_output=True, text=True,
        )
        self.assertEqual(result.returncode, expected, f"{script} {args}: {result.stdout} {result.stderr}")
        if script == "rpc" and expected == 2:
            self.assertEqual(result.stdout, "", "Rejected RPC requests must not emit a reply")
            return {}

        # Require a single jshn response without stray output before, inside or after it.
        records = result.stdout.split("\0")
        self.assertEqual(records[0], "json_init")
        self.assertEqual(records[-2:], ["json_dump", ""])
        fields = {}
        for record in records[1:-2]:
            parts = record.split("\t", 2)
            self.assertEqual(len(parts), 3, f"Unexpected output in {script} reply: {record!r}")
            kind, key, value = parts
            self.assertTrue(key)
            self.assertNotIn(key, fields)
            self.assertIn(kind, ("boolean", "string"))
            if kind == "boolean":
                self.assertIn(value, ("0", "1"))
                value = value == "1"
            fields[key] = value
        self.assertTrue(fields, f"Empty {script} reply")
        return fields
