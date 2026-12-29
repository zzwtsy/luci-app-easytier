"""Keep file and ubus grants exact in both directions."""

import json
import unittest

from .helpers import ROOT


def normalize_methods(mapping):
    # ACL method lists are unordered. Keep duplicates visible.
    return {key: sorted(value) if isinstance(value, list) else value for key, value in mapping.items()}


class ACLTests(unittest.TestCase):
    maxDiff = None

    def setUp(self):
        path = ROOT / "usr/share/rpcd/acl.d/luci-app-easytier.json"
        document = json.loads(path.read_text(encoding="utf-8"), object_hook=normalize_methods)
        self.assertEqual(set(document), {"luci-app-easytier"})
        self.acl = document["luci-app-easytier"]
        self.assertEqual(set(self.acl), {"description", "read", "write"})

    def test_read_permissions(self):
        self.assertEqual(self.acl["read"], {
            "uci": ["easytier"],
            "ubus": {"file": ["exec", "read"]},
            "file": {
                "/usr/libexec/easytier/rpc status": ["exec"],
                "/usr/libexec/easytier/rpc update-status": ["exec"],
                "/usr/libexec/easytier/rpc conninfo *": ["exec"],
                "/usr/libexec/easytier/rpc netinfo": ["exec"],
                "/usr/libexec/easytier/rpc netinfo *": ["exec"],
                "/usr/libexec/easytier/rpc logs *": ["exec"],
                "/etc/easytier/config.toml": ["read"],
                "/etc/easytier/et_machine_id": ["read"],
            },
        })

    def test_write_permissions(self):
        self.assertEqual(self.acl["write"], {
            "uci": ["easytier"],
            "ubus": {"file": ["exec", "remove", "write"]},
            "cgi-io": ["upload"],
            "file": {
                "/usr/libexec/easytier/manage clear-logs": ["exec"],
                "/usr/libexec/easytier/manage reset-database": ["exec"],
                "/usr/libexec/easytier/manage install-upload *": ["exec"],
                "/usr/libexec/easytier/manage check-update": ["exec"],
                "/usr/libexec/easytier/manage install-update *": ["exec"],
                "/etc/init.d/easytier start": ["exec"],
                "/etc/init.d/easytier stop": ["exec"],
                "/etc/init.d/easytier restart": ["exec"],
                "/etc/easytier/config.toml": ["write"],
                "/etc/easytier/et_machine_id": ["remove", "write"],
                "/tmp/easytier-upload": ["write"],
            },
        })
