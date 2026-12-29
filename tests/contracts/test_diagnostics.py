"""Exercise LuCI requests and RPC dispatch against independent CLI expectations."""

import json
import os
import subprocess

from .helpers import HERE, HelperTestCase, case_labels


QUERIES = {
    "node": ["node"],
    "peer": ["peer"],
    "connector": ["connector"],
    "stun": ["stun"],
    "route": ["route"],
    "peer-center": ["peer-center"],
    "vpn-portal": ["vpn-portal"],
    "proxy": ["proxy"],
    "acl": ["acl", "stats"],
    "mapped-listener": ["mapped-listener"],
    "stats": ["stats"],
}


class DiagnosticTests(HelperTestCase):
    def setUp(self):
        super().setUp()
        self.config = {"CORE_BIN": str(self.core), "CORE_RUNNING": "1", "HAS_TIMEOUT": "1"}
        self.cli.touch(mode=0o755)
        self.argv = self.work / "cli.argv"

    def test_luci_sources_and_requests(self):
        requests = json.loads(subprocess.check_output(["node", HERE / "diagnostics.mjs"], timeout=10))
        self.assertCountEqual([key for key, calls in requests], [*QUERIES, "log"])
        rpc = "/usr/libexec/easytier/rpc"
        for key, calls in requests:
            with self.subTest(key=key):
                if key == "log":
                    self.assertEqual(calls, [[rpc, "logs", "core"]])
                else:
                    plain = [rpc, "conninfo", key]
                    expected = [[*plain, "json"], plain] if key in ("peer", "route") else [plain]
                    self.assertEqual(calls, expected)

    def test_cli_argument_boundaries_and_format(self):
        self.assertCountEqual(case_labels("rpc", "key"), [*QUERIES, "*"])
        for key, args in QUERIES.items():
            for options, prefix in (([], []), (["json"], ["--output", "json"]), (["other", "extra"], [])):
                with self.subTest(key=key, options=options):
                    self.argv.write_bytes(b"")
                    reply = self.call("rpc", "conninfo", key, *options, **self.config)
                    self.assertIs(reply["success"], True)
                    expected = ["5", str(self.cli), *prefix, *args]
                    self.assertEqual(self.argv.read_text().split("\0"), [*expected, ""])

    def test_official_cli_accepts_diagnostic_arguments(self):
        cli = os.environ.get("EASYTIER_TEST_CLI")
        if not cli:
            self.skipTest("Set EASYTIER_TEST_CLI to check the official CLI parser")
        for key, args in QUERIES.items():
            with self.subTest(key=key):
                # Parse the subcommand and JSON option without contacting a running Core.
                subprocess.run(
                    [cli, "--output", "json", *args, "--help"],
                    check=True, stdout=subprocess.DEVNULL, timeout=5,
                )

    def test_unknown_queries_never_run_the_cli(self):
        for key in ("", "log", "unknown-query", "acl stats", "--help"):
            with self.subTest(key=key):
                self.call("rpc", "conninfo", key, "json", expected=2, **self.config)
                self.assertFalse(self.argv.exists())

    def test_logs_have_their_own_component_allowlist(self):
        for component in ("core", "web"):
            reply = self.call("rpc", "logs", component, **self.config)
            self.assertEqual(reply, {"output": "EasyTier log message"})
        self.call("rpc", "logs", "unknown", expected=2, **self.config)
        self.assertFalse(self.argv.exists())

    def test_exit_status_controls_success_and_output_is_preserved(self):
        for code, success in (("0", True), ("1", False), ("124", False)):
            with self.subTest(code=code):
                reply = self.call("rpc", "conninfo", "peer", "json", CLI_EXIT=code, **self.config)
                self.assertEqual(reply, {"success": success, "output": "--output json peer"})

    def test_unavailable_components_do_not_invoke_the_cli(self):
        for core, installed, timeout, expected in (
            ("0", True, "1", "EasyTier Core is not running"),
            ("1", True, "0", "The timeout utility is unavailable"),
            ("1", False, "1", "easytier-cli is not installed"),
        ):
            with self.subTest(expected=expected):
                if installed:
                    self.cli.touch(mode=0o755)
                else:
                    self.cli.unlink(missing_ok=True)
                config = dict(self.config, CORE_RUNNING=core, HAS_TIMEOUT=timeout)
                reply = self.call("rpc", "conninfo", "peer", "json", **config)
                self.assertEqual(reply, {"success": False, "output": expected})
                self.assertFalse(self.argv.exists())
