#!/usr/bin/env python3

from __future__ import annotations

import pathlib
import tempfile
import unittest
from unittest.mock import patch

from scripts.checks import translations as check_translations


class TranslationCheckTests(unittest.TestCase):
    def test_extraction_keeps_references_only_for_static_translatable_messages(self) -> None:
        files = {
            "htdocs/luci-static/resources/page.js":
                '_("Page");\n_("Open", "verb");\n_(reply.message);\n',
            "root/usr/share/luci/menu.d/menu.json":
                '{"item": {\n"title": "Page", "path": "ignored"}}',
            "root/usr/share/rpcd/acl.d/acl.json":
                r'{"acl": {"description": "Manage \"Web\"", "read": {"file": ["ignored"]}}}',
            "root/usr/libexec/easytier/manage":
                '# error "comment"\nerror "$reply"\nsuccess \'Saved\'\n',
            "root/usr/libexec/easytier/update":
                'error "Expired"\n',
            "root/usr/share/easytier/manage-upload.sh":
                'if check; then :; else error "Failed"; fi\n',
        }
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            for name, content in files.items():
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content, encoding="utf-8")
            with patch.object(check_translations, "APP_ROOT", root):
                self.assertEqual(check_translations.extract_sources(), {
                    ("", "Page"): ["htdocs/luci-static/resources/page.js:1", "root/usr/share/luci/menu.d/menu.json:2"],
                    ("verb", "Open"): ["htdocs/luci-static/resources/page.js:2"],
                    ("", 'Manage "Web"'): ["root/usr/share/rpcd/acl.d/acl.json:1"],
                    ("", "Saved"): ["root/usr/libexec/easytier/manage:3"],
                    ("", "Expired"): ["root/usr/libexec/easytier/update:1"],
                    ("", "Failed"): ["root/usr/share/easytier/manage-upload.sh:1"],
                })

    def test_multiline_keys_and_management_replies_are_checked(self) -> None:
        catalog = 'msgid ""\n"first "\n"second"\nmsgstr ""\n'
        self.assertEqual(check_translations.parse_catalog(catalog), {("", "first second")})
        replies = check_translations.extract_management_strings()
        self.assertIn(("", "Database files removed"), replies)
        self.assertIn(("", "Binary validation or staging failed"), replies)

    def test_new_javascript_string_fails_until_both_catalogs_register_it(self) -> None:
        new_key = ("", "New untranslated string")
        extracted = {new_key}
        catalogs = {
            "POT": set(),
            "Chinese PO": set(),
        }
        self.assertEqual(
            check_translations.missing_catalog_keys(extracted, catalogs),
            {"POT": {new_key}, "Chinese PO": {new_key}},
        )

    def test_registered_key_passes(self) -> None:
        key = ("", "Registered string")
        self.assertEqual(check_translations.missing_catalog_keys({key}, {"POT": {key}, "Chinese PO": {key}}), {})

    def test_unused_keys_and_missing_keys_are_reported_for_each_catalog(self) -> None:
        sources = {("", "New"): ["page.js:9"]}
        catalog = 'msgid "Old"\nmsgstr "旧"\n\n#~ msgid "New"\n#~ msgstr "新"\n'
        errors = check_translations.catalog_errors(sources, catalog, catalog)
        self.assertEqual(len(errors), 4)
        for name in ["POT", "Chinese PO"]:
            self.assertIn(f"{name} is missing ('', 'New') (page.js:9)", errors)
            self.assertIn(f"{name} has an unused key ('', 'Old')", errors)

    def test_only_active_chinese_translations_must_be_nonempty_and_approved(self) -> None:
        sources = {("", "EasyTier"): []}
        template = 'msgid "EasyTier"\nmsgstr ""'
        translated = (
            '#, fuzzy\nmsgid ""\nmsgstr ""\n\n'
            '#~ msgid "Obsolete"\n#~ msgstr ""\n\n'
            'msgid "EasyTier"\nmsgstr ""\n"Easy"\n"Tier"'
        )
        self.assertEqual(check_translations.catalog_errors(sources, template, translated), [])
        for text, error in [
            (template, "empty"),
            (template + '\n"  "', "empty"),
            ('#, javascript-format, fuzzy\nmsgid "EasyTier"\nmsgstr "EasyTier"', "fuzzy"),
        ]:
            with self.subTest(error=error, text=text):
                errors = check_translations.catalog_errors(sources, template, text)
                self.assertEqual(len(errors), 1)
                self.assertIn(error, errors[0])

    def test_luci_placeholders_keep_order_type_and_count_without_gettext_flags(self) -> None:
        message = "100% free, %%s, %s: %02d (%.1f)"
        sources = {("", message): []}
        template = f'msgid "{message}"\nmsgstr ""'
        valid = f'msgid "{message}"\nmsgstr "完全免费，%%s，%s：%02d (%.1f)"'
        self.assertEqual(check_translations.catalog_errors(sources, template, valid), [])
        for value in ["%s", "%s %02d %d", "%s %02d %.1f %s", "%02d %s %.1f", "%%s %02d %.1f"]:
            with self.subTest(value=value):
                translated = f'msgid "{message}"\nmsgstr "{value}"'
                errors = check_translations.catalog_errors(sources, template, translated)
                self.assertEqual(len(errors), 1)
                self.assertIn("placeholders", errors[0])


if __name__ == "__main__":
    unittest.main()
