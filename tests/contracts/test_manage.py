"""Test the write dispatcher without modifying any real database files."""

from .helpers import HelperTestCase, case_labels


class ManagementTests(HelperTestCase):
    def setUp(self):
        super().setUp()
        self.db.mkdir()
        self.default = self.db / "et.db"
        self.custom = self.db / "custom.db"
        self.default.touch()
        self.custom.touch()
        self.removed = self.work / "removed"

    def test_management_operations_are_allowlisted(self):
        self.assertCountEqual(case_labels("manage", "1"), [
            "clear-logs", "reset-database", "install-upload", "check-update|install-update", "*",
        ])
        for operation in ("", "status", "unknown-operation"):
            reply = self.call("manage", operation, expected=1)
            self.assertEqual(reply, {"success": False, "message": "Unknown operation"})

    def test_install_upload_forwards_only_the_filename_as_one_argument(self):
        name = "release archive.tar.gz"
        reply = self.call("manage", "install-upload", name, "extra")
        self.assertEqual(reply, {"success": True, "message": "Upload dispatched"})
        self.assertEqual((self.work / "upload.argv").read_text(), name + "\0")
        self.assertFalse(self.removed.exists())

    def test_clear_logs_only_replaces_the_two_legacy_files(self):
        reply = self.call("manage", "clear-logs", "ignored")
        self.assertEqual(reply, {"success": True, "message": "Legacy EasyTier log files cleared"})
        expected = []
        for path in ("/tmp/easytier.log", "/tmp/easytierweb.log"):
            expected.extend([
                "mktemp /tmp/.easytier-log.XXXXXX",
                "chmod 0600 temporary-log",
                f"mv -f -- temporary-log {path}",
            ])
        self.assertEqual((self.work / "log.actions").read_text().splitlines(), expected)
        self.assertFalse(self.removed.exists())

    def test_reset_refuses_unavailable_or_changed_configuration_and_running_web(self):
        for config in (
            {"NO_SECTION": "1"},
            {"DROP_SECTION": "1"},
            {"DB": str(self.custom), "NEXT_DB": str(self.default)},
            {"DB": str(self.custom), "RUNNING": "1"},
        ):
            with self.subTest(config=config):
                reply = self.call("manage", "reset-database", expected=1, **config)
                self.assertIs(reply["success"], False)
                self.assertFalse(self.removed.exists())

    def test_reset_refuses_missing_paths_and_symlinks(self):
        (self.db / "file-link").symlink_to(self.custom)
        (self.db / "dir-link").symlink_to(self.db, target_is_directory=True)
        for path in ("missing.db", "file-link", "dir-link/custom.db", "../db/custom.db"):
            with self.subTest(path=path):
                reply = self.call("manage", "reset-database", expected=1, DB=str(self.db / path))
                self.assertIs(reply["success"], False)
                self.assertFalse(self.removed.exists())

    def test_reset_only_removes_selected_database_and_sidecars(self):
        for path, target in (("", str(self.default)), (str(self.custom), str(self.custom))):
            with self.subTest(path=path):
                reply = self.call("manage", "reset-database", DB=path)
                self.assertIs(reply["success"], True)
                expected = ["-f", "--", target, target + "-wal", target + "-shm"]
                self.assertEqual(self.removed.read_text().splitlines(), expected)
                self.removed.unlink()
