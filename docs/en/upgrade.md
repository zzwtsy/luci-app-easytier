# Upgrades and rollback

[Project home](../../README_EN.md) · [简体中文](../upgrade.md)

This branch uses LuCI app 3.1.0 and [defaults to Core 2.7.0](../../version.mk). Read the [Core 2.7.0 release notes](https://github.com/EasyTier/EasyTier/releases/tag/v2.7.0) and check whether the release is marked as a pre-release.

## Back up before upgrading

If you reach the router over EasyTier, arrange another way to log in first. Selecting **Stop** on the Overview page stops both Core and Web.

1. Record the installed versions, binary paths and core package (`easytier` or `easytier-noweb`). Before [updating Core and CLI online](usage.md#update-core-and-cli-online), save copies of both `easytier-core` and `easytier-cli` off the device.
2. Save copies of the UCI files `/etc/config/easytier` and `/etc/config/firewall` and the TOML file `/etc/easytier/config.toml` off the device.
3. If you are also upgrading the self-hosted Web Console, check the database path in `web_db_path`. A blank path defaults to `/etc/easytier/et.db`. Stop the Web service, then back up the database together with any remaining `-wal` and `-shm` files.

**Rolling back self-hosted Web requires a copy of its database from before migration.** Online updates in LuCI replace only Core and CLI. To upgrade self-hosted Web separately, [update the package that includes Web](#update-packages) or [upload the Web binary](usage.md#upload-custom-binaries).

## Upgrade to Core 2.7.2

- **DNS** — Both `--accept-dns true` and `--tld-dns-zone` still work. Keep your existing `accept_dns` and `tld_dns_zone` UCI settings. For new TOML configurations, use `dns.domain` to set the Magic DNS domain.
- **Command-line mode** — Core 2.7.1 supports [local static DNS records](usage.md#add-local-static-dns-records). Core 2.7.2 adds [port forwarding comments](usage.md#label-port-forwarding-rules). Remove `-c`, `--config-file` and `--config-dir` from additional arguments before enabling either feature. Older versions keep forwarding traffic and skip unsupported records or comments. To resolve names on the LAN, [configure dnsmasq manually](usage.md#resolve-names-on-the-lan-with-dnsmasq).
- **Self-hosted Web Console** — [Additional OIDC audiences](usage.md#trust-additional-oidc-audiences) require Web 2.7.2 or later. Check its version separately. Online Core and CLI updates leave the Web binary in place.
- **DERP** — Keep DERP disabled until every node in the same OSPF topology has been upgraded to a version that supports DERP. See the [upstream rolling upgrade guide](https://github.com/EasyTier/EasyTier/blob/v2.7.2/docs/overlay-peers.md#rolling-upgrades).

## Migrate to Core 2.7.0

If you have already migrated, skip to [Update packages](#update-packages). If you upgrade directly to 2.7.2 from a version earlier than 2.7.0, review the features you use below. Core, heartbeat and Gateway options require matching binaries. If you use custom paths, check the versions at those paths.

### WireGuard portal and TOML

- In CLI mode, set a non-empty network secret under **Settings → General Settings**. Under **Settings → Security**, change `wg://IP:PORT/CIDR` to `wg://IP:PORT` and supply a dedicated Base64-encoded 32-byte WireGuard private key. Add each client as `NAME=IPv4/PREFIX`, for example `client1=10.14.14.1/24`.
- In configuration file mode, follow the [config.toml example](../../luci-app-easytier/root/etc/easytier/config.toml) to set the portal private key and replace `client_cidr` with one `[[vpn_portal_config.clients]]` block per client. The example portal settings are commented out.

In CLI mode, a legacy portal URL or missing private key prevents Core from starting and generates a log message. In configuration file mode, Core validates the TOML before startup and stops if validation fails. Export new client configurations after migration.

### Web configuration and self-hosted Web Console

When Core uses Web configuration, enter the full URL, for example `udp://config-server.easytier.cn:22020/username`. Existing official username shortcuts expand at startup without changing the saved UCI value.

To use Gateway on a self-hosted Web Console, select central network mode and disable Webhook. The Gateway Peer URL must use the same protocol as the Web service, either `udp://` or `tcp://`.

### IPv4 targets for connectivity checks

If connectivity checks are enabled, review each `checkip` entry under **Settings → System Integration → Check IPs**. Use four decimal numbers from 0 to 255 separated by dots, for example `10.0.0.1`. Correct addresses with leading zeros, shorthand addresses and addresses with masks, such as `010.0.0.1`, `10.0.1` and `10.0.0.1/24`.

LuCI validates both saved entries and new input when you save. The watchdog skips invalid entries. If no valid target remains or `ping` is unavailable, it skips the check. If at least one target is valid and all valid targets are unreachable, it restarts the entire EasyTier service, including the Web Console if enabled.

## Update packages

If you configured the GitHub Pages feed, upgrade only the EasyTier packages. Avoid a bulk system upgrade. For `easytier-noweb`, replace `easytier` in the command with `easytier-noweb`. If the Chinese translation is installed, you can append `luci-i18n-easytier-zh-cn` to the upgrade command.

### OpenWrt 24.10

```sh
opkg update
opkg upgrade easytier luci-app-easytier
```

### OpenWrt 25.12 series

```sh
apk update
apk upgrade easytier luci-app-easytier
```

Snapshot has no stable feed. For Snapshot or local packages, download the matching archive from [project releases](https://github.com/zzwtsy/luci-app-easytier/releases) and follow the [installation guide](installation.md).

## Check services and firewall access after upgrading

Under **VPN → EasyTier → Overview**, confirm the binary versions and check that the enabled components are running. If EasyTier manages the firewall, review access to services on the router under **Settings → System Integration**.

The first time the service loads the firewall configuration, it preserves any existing `allow_router_input` value. If unset, access is enabled when the old `auto_config_firewall` is `1`, empty or missing. Any other value disables access. The service commits the UCI configuration with `firewall_input_migration_version=1` so later starts skip this migration.

## Roll back to an earlier version

**If you use DERP**, disable it on all nodes before downgrading any node or adding an older one. Wait for OSPF to withdraw all related adjacencies across the topology before proceeding.

If you only updated Core and CLI online in LuCI, check the active paths, [upload both backed-up binaries](usage.md#upload-custom-binaries) and restart manually. Compatibility problems after installation do not trigger an automatic rollback. For a package manager upgrade, follow the package rollback steps below.

### Prepare and check the old packages

1. The feed keeps only the current version. Download an older ZIP matching the device architecture and OpenWrt SDK from [project releases](https://github.com/zzwtsy/luci-app-easytier/releases). Verify it against `SHA256SUMS` from the same release. Stop if verification fails.
2. Create the rollback directory on the device and check that it is empty. Move any existing files elsewhere to avoid mixing versions.

```sh
mkdir -p /tmp/easytier-rollback
ls -la /tmp/easytier-rollback
```

Extract the verified ZIP into that directory, then enter it and check its contents.

```sh
cd /tmp/easytier-rollback
pwd
ls -la
```

Confirm that the current directory is `/tmp/easytier-rollback` and all packages came from the same archive. Stay in this directory in the same terminal and run the command for your OpenWrt version.

### Install the older packages

For `easytier-noweb`, replace the core package argument with `./easytier-noweb_*.ipk` or `./easytier-noweb-*.apk`. The two core packages conflict. To roll back the Chinese translation too, append the corresponding `.ipk` or `.apk` filename to the command.

**OpenWrt 24.10**

```sh
opkg --force-downgrade install ./easytier_*.ipk ./luci-app-easytier_*.ipk
```

**OpenWrt 25.12 and later, including Snapshot**

```sh
apk add --allow-untrusted ./easytier-[0-9]*.apk ./luci-app-easytier-*.apk
```

### Restore data and configuration

Rolling back packages leaves committed EasyTier and firewall UCI changes in place. It does not restore custom binaries uploaded through LuCI. Restore the pre-upgrade UCI and TOML files and upload the appropriate binaries as needed. If you host the Web Console, stop Web before restoring the database and its companion files from the same pre-upgrade backup. Start the service and check the versions and connections.

A local APK rollback records the exact version of each installed file. To return to feed versions later, run `apk update`, then `apk upgrade --available easytier luci-app-easytier`. Adjust the package names to match your installation. Always specify the package names.

For more options, see the OpenWrt documentation for [opkg](https://openwrt.org/docs/guide-user/additional-software/opkg) and [apk](https://openwrt.org/docs/guide-user/additional-software/apk).
