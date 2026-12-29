"""Test status, interface selection and traffic reporting with a fake sysfs."""

from .helpers import HelperTestCase, case_labels


class RPCTests(HelperTestCase):
    def test_read_operations_are_allowlisted(self):
        self.assertCountEqual(case_labels("rpc", "1"), ["status", "update-status", "conninfo", "netinfo", "logs", "*"])
        for operation in ("", "unknown-operation", "reset-database"):
            self.call("rpc", operation, expected=2)

    def test_status_and_netinfo_share_interface_selection(self):
        stats = self.work / "net/mesh0/statistics"
        stats.mkdir(parents=True)
        (stats / "rx_bytes").write_text("0\n")
        (stats / "tx_bytes").write_text("42\n")
        for mode, tun, expected in (
            ("etcmd", "mesh0", "mesh0"), ("", "mesh0", "mesh0"), ("etcmd", "", "tun0"),
            ("config", "mesh0", "tun0"), ("web", "mesh0", "tun0"),
        ):
            with self.subTest(mode=mode, tun=tun):
                config = {"MODE": mode, "TUN": tun}
                status = self.call("rpc", "status", **config)
                self.assertEqual(status["etcmd"], mode or "etcmd")
                self.assertEqual(status["interface"], expected)
                info = self.call("rpc", "netinfo", **config)
                self.assertEqual(info["interface"], expected)
                self.assertEqual(info["mtu"], "")
                # A zero counter is different from a missing device.
                counters = (info["available"], info["rx_bytes"], info["tx_bytes"])
                self.assertEqual(counters, (True, "0", "42") if expected == "mesh0" else (False, "", ""))
                explicit = self.call("rpc", "netinfo", "other0", **config)
                self.assertEqual(explicit["interface"], "other0")

    def test_invalid_interface_names_are_rejected(self):
        for name in (".", "..", "tun..0", "a/b", "tun 0"):
            with self.subTest(name=name):
                self.call("rpc", "netinfo", name, expected=2)

    def test_status_preserves_database_path_only_with_a_section(self):
        for path in ("", "/var/lib/easytier/custom.db"):
            self.assertEqual(self.call("rpc", "status", DB=path)["web_db_path"], path)
        status = self.call("rpc", "status", NO_SECTION="1")
        self.assertNotIn("web_db_path", status)
        self.assertNotIn("etcmd", status)

    def test_default_binary_paths(self):
        status = self.call("rpc", "status")
        self.assertEqual(status["easytierbin"], "/usr/bin/easytier-core")
        self.assertEqual(status["webbin"], "/usr/bin/easytier-web")

    def test_only_executable_files_count_as_installed(self):
        self.core.touch(mode=0o644)
        unavailable = self.call("rpc", "status", CORE_BIN=str(self.core), WEB_BIN=str(self.work))
        self.assertIs(unavailable["core_installed"], False)
        self.assertIs(unavailable["web_installed"], False)
        self.web.touch(mode=0o644)
        self.core.chmod(0o755)
        partial = self.call("rpc", "status", CORE_BIN=str(self.core), WEB_BIN=str(self.web))
        self.assertIs(partial["core_installed"], True)
        self.assertIs(partial["web_installed"], False)

    def test_running_and_enabled_flags_are_independent(self):
        for running in ("0", "1"):
            with self.subTest(running=running):
                enabled = "1" if running == "0" else "0"
                status = self.call(
                    "rpc", "status", CORE_RUNNING=running, CORE_ENABLED=enabled, RUNNING=running, WEB_ENABLED=enabled,
                )
                for component in ("core", "web"):
                    self.assertIs(status[f"{component}_running"], running == "1")
                    self.assertIs(status[f"{component}_enabled"], enabled == "1")

    def test_version_queries_do_not_affect_component_status(self):
        self.core.touch(mode=0o755)
        self.web.touch(mode=0o755)
        for timeout, version in (("0", "unknown"), ("1", "easytier-web v2.7.0")):
            with self.subTest(timeout=timeout):
                reply = self.call(
                    "rpc", "status", CORE_BIN=str(self.core), WEB_BIN=str(self.web),
                    HAS_TIMEOUT=timeout, CORE_RUNNING="1", CORE_ENABLED="1",
                )
                expected = {
                    "easytierbin": str(self.core), "webbin": str(self.web),
                    "core_installed": True, "core_version": "unknown", "core_running": True, "core_enabled": True,
                    "web_installed": True, "web_version": version, "web_running": False, "web_enabled": False,
                }
                self.assertEqual({key: reply[key] for key in expected}, expected)
