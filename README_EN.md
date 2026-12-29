# luci-app-easytier

[![OpenWrt](https://img.shields.io/badge/OpenWrt-24.10%2B-orange.svg)](https://openwrt.org)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[简体中文](README.md)

Manage an [EasyTier](https://github.com/EasyTier/EasyTier) network from LuCI on OpenWrt. Join an existing network, see which peers connect directly or through a relay, and investigate latency and packet loss.

**[Download packages](https://github.com/zzwtsy/luci-app-easytier/releases)** · [Quick start](#quick-start) · [User guide](docs/en/usage.md) · [Upgrades](docs/en/upgrade.md) · [FAQ](docs/en/faq.md)

![Diagnostics showing direct and relayed connections, latency, packet loss and traffic](docs/image/Diagnostics.png)

<details>
<summary>More screenshots of Overview, Settings, Configuration File and Web Console</summary>

The screenshots use the LuCI Bootstrap dark theme with sample peers, traffic and settings.

![Service status, peer connections and binary management on the Overview page](docs/image/Overview.png)

![Core startup method, network identity, virtual addresses and peers](docs/image/Settings.png)

![TOML editor with a startup mode hint and unsaved changes](docs/image/ConfigurationFile.png)

![Web Console port settings and address preview](docs/image/WebConsole.png)

</details>

## Features

- **Configure your network** using LuCI forms, a TOML file or a remote configuration server.
- **Diagnose connections** by searching peers, sorting by latency or packet loss and inspecting protocol, traffic and NAT details.
- **Monitor services** with status, version and memory readings for Core and Web, plus optional connectivity checks.
- **Manage network access** through OpenWrt interfaces, firewall rules and forwarding policies.
- **Host a Web Console** with configurable ports, sign-in methods and database location.

## Quick start

> [!WARNING]
> **Upgrading to Core 2.7.0?** Back up UCI, TOML and your self-hosted Web database first. The database migration requires a pre-upgrade backup for rollback. Read the [upgrade guide](docs/en/upgrade.md) before you start.

### 1. Choose a package

Check the package architecture on your router. Download a ZIP matching your architecture and firmware along with `SHA256SUMS` from the same [release](https://github.com/zzwtsy/luci-app-easytier/releases).

| OpenWrt | Format | Check architecture |
| --- | --- | --- |
| 24.10 | IPK | `opkg print-architecture` |
| 25.12 and later | APK | `apk --print-arch` |
| Snapshot | APK | `apk --print-arch` |

The 24.10 and 25.12 series have [signed feeds](docs/en/installation.md#signed-feeds). Each series uses one SDK, identified by the ZIP filename suffix. Snapshot packages are only available from Releases.

### 2. Install Core and LuCI

[Verify the ZIP's SHA256](docs/en/installation.md#local-packages) before extracting it. Install only one core package.

- **Simplified Chinese or no-web** — Use the command in the ZIP's `README_PACKAGE.md` that includes the translation or the smaller `easytier-noweb` package.
- **Standard installation** — Upload `easytier` and `luci-app-easytier` to `/tmp/` on your router. Check that the patterns below match only those two files. Run the command for your firmware.

**OpenWrt 24.10**

```sh
opkg install /tmp/easytier_*.ipk /tmp/luci-app-easytier_*.ipk
```

**OpenWrt 25.12 and later, including Snapshot**

```sh
apk add --allow-untrusted /tmp/easytier-[0-9]*.apk /tmp/luci-app-easytier-*.apk
```

### 3. Join an existing network

1. Refresh LuCI, open **VPN → EasyTier → Settings → General Settings** and select **Enable EasyTier Core**.
2. Choose **CLI Arguments**. Enter the network name, secret and peer addresses. Enable DHCP or set a virtual IP, then save and apply.
3. On **Overview**, check that Core shows **Running** and select **Load Peers** to verify the connection. If Core fails to start, see the [startup checklist](docs/en/faq.md#why-is-core-missing-or-failing-to-start).

## Documentation

| Guide | Topics |
| --- | --- |
| [Installation](docs/en/installation.md) | Architectures, signed feeds, smaller packages and manual installation |
| [User guide](docs/en/usage.md) | Startup methods, diagnostics, binary uploads and Web Console |
| [Upgrades and rollback](docs/en/upgrade.md) | Backups, migration, updates and recovery |
| [FAQ](docs/en/faq.md) | Installation errors, startup failures and missing peers |
| [Development](DEVELOPMENT_EN.md) | Building from source, testing and publishing |

## About

Based on the [official EasyTier LuCI project](https://github.com/EasyTier/luci-app-easytier), this integration uses LuCI JavaScript views, rpcd ACLs and procd on OpenWrt. Builds verify the SHA256 of [official EasyTier releases](https://github.com/EasyTier/EasyTier/releases). The service starts without downloading binaries.

[Apache License 2.0](LICENSE)
