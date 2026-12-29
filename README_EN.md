# luci-app-easytier

English | [简体中文](README.md)

[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![OpenWrt](https://img.shields.io/badge/OpenWrt-24.10%2B-orange.svg)](https://openwrt.org)

A LuCI application for configuring and managing [EasyTier](https://github.com/EasyTier/EasyTier) on OpenWrt.

## Upgrading to Core 2.7.0

This branch updates LuCI to 3.1.0 and the default Core to [v2.7.0](https://github.com/EasyTier/EasyTier/releases/tag/v2.7.0), currently marked as an upstream pre-release. Back up UCI, TOML, and any self-hosted Web Console database before upgrading. The Web database is migrated; rolling back Core also requires restoring the pre-upgrade database.

- Use a full Web configuration URL, such as `udp://config-server.easytier.cn:22020/username`. Existing official username shortcuts are expanded at startup without rewriting the saved UCI value.
- Migrate old WireGuard portal URLs from `wg://IP:PORT/CIDR` to `wg://IP:PORT`, set a non-empty network secret, supply a dedicated portal private key, and add named clients as `NAME=IPv4/PREFIX`. Export new client configurations after upgrading. Legacy URLs or missing keys stop startup with a migration message.
- Replace the old TOML `client_cidr` field with `[[vpn_portal_config.clients]]`; see the repository's `config.toml` example. Invalid TOML is rejected before startup.
- The new Core, heartbeat, and Gateway settings require matching binaries. The Gateway peer URL scheme must match the Web service protocol. Gateway requires central network mode and cannot be combined with Webhook mode.

## UI preview

These screenshots use the LuCI Bootstrap dark theme with sample peers, traffic statistics, and settings.

![EasyTier overview showing service status, peer connections, and program management](docs/image/Overview.png)

<details>
<summary>View settings, diagnostics, configuration file, and Web Console pages</summary>

![EasyTier Core settings for startup method, network identity, virtual addresses, and peers](docs/image/Settings.png)

![EasyTier diagnostics showing latency, packet loss, and expanded connection details for one peer](docs/image/Diagnostics.png)

![EasyTier TOML editor showing a startup method warning and unsaved changes](docs/image/ConfigurationFile.png)

![EasyTier Web Console port settings and address preview](docs/image/WebConsole.png)

</details>

## Differences from upstream

This project is based on the [official EasyTier LuCI project](https://github.com/EasyTier/luci-app-easytier) and targets OpenWrt 24.10 and later. EasyTier Core comes from [official releases](https://github.com/EasyTier/EasyTier/releases); this repository focuses on the LuCI integration, service management, and OpenWrt package build and distribution.

- **LuCI and platform support:** Uses LuCI JavaScript views and rpcd ACLs, targeting OpenWrt 24.10, 25.12, and later. The upstream project centers on the legacy LuCI Lua architecture and lists support for OpenWrt 18.06 through 26.x.
- **Build and distribution:** Pins the EasyTier version for each target architecture and verifies its SHA256 during the build. It also provides signed IPK/APK package feeds. Devices update the core through the package manager; the service does not download binaries at startup.
- **Runtime maintenance:** Optionally checks configured IPv4 targets and restarts the entire EasyTier service when all targets are unreachable.

UCI configuration, TOML editing, peer diagnostics, binary upload, and Web Console management overlap with the upstream project. The main differences are the OpenWrt integration and package maintenance workflows.

## Supported platforms

- OpenWrt 24.10, 25.12, and later, including Snapshot.
- OpenWrt architectures for which EasyTier publishes Linux binaries: ARM, AArch64, MIPS, MIPSel, and x86_64. Check the build output for the exact target architecture.
- LuCI JavaScript views, rpcd ACLs, and procd service management. Legacy LuCI Lua pages are not supported.

## Install

Download the package matching your device architecture and OpenWrt release from Releases. OpenWrt 24.10 uses IPK; OpenWrt 25.12 and later use APK. Install one core package with the LuCI application:

OpenWrt 24.10:

```sh
opkg install /tmp/easytier_*.ipk /tmp/luci-app-easytier_*.ipk
```

OpenWrt 25.12 and later:

```sh
apk add --allow-untrusted /tmp/easytier-[0-9]*.apk /tmp/luci-app-easytier-*.apk
```

`easytier` includes `easytier-core`, `easytier-cli`, and the embedded Web Console binary where supported by the architecture. Use `easytier-noweb` instead on storage-constrained devices or when the embedded Web Console is not needed. The two core packages conflict and cannot be installed together.

You can install only `luci-app-easytier` and upload a custom build from the program management section of **VPN → EasyTier → Overview**. The plugin does not download binaries on the device during boot or service startup.

### Install from the GitHub Pages package feed

Signed packages currently use pinned OpenWrt 24.10.8 and 25.12.5 SDKs. The 24.10.8 feed address stays unchanged; the 25.12 series uses `feeds/25.12/`, with the feed directory maintained independently of the SDK version. Each feed and architecture keeps the current EasyTier packages. Older versions remain available from Releases, whose archive names retain the exact SDK version. Snapshot packages are available only from Releases, without a stable feed.

Use the package architecture for your device. On 24.10, check it with `opkg print-architecture`; on 25.12 and later, use `apk --print-arch`. A series feed address does not guarantee compatibility with every point release: check userspace package dependencies and validate operation on the device. Install `kmod-tun` from the official feed matching the device firmware. For other releases, use the matching package archive from Releases.

Existing `feeds/25.12.5/` addresses remain compatibility aliases serving the same current packages as `feeds/25.12/`; they do not pin the build SDK to 25.12.5 permanently. Use the series address below for new installations.

OpenWrt 24.10.8:

```sh
. /etc/openwrt_release
FEED_BASE=https://zzwtsy.github.io/luci-app-easytier
ARCH="$DISTRIB_ARCH"
wget -O /tmp/easytier-opkg.pub "$FEED_BASE/keys/easytier-opkg.pub"
opkg-key add /tmp/easytier-opkg.pub
echo "src/gz easytier $FEED_BASE/feeds/24.10.8/$ARCH/packages_ci" >> /etc/opkg/customfeeds.conf
opkg update
opkg install easytier luci-app-easytier luci-i18n-easytier-zh-cn
```

OpenWrt 25.12 series:

```sh
. /etc/openwrt_release
FEED_BASE=https://zzwtsy.github.io/luci-app-easytier
ARCH="$DISTRIB_ARCH"
wget -O /etc/apk/keys/easytier-apk.pem "$FEED_BASE/keys/easytier-apk.pem"
echo "$FEED_BASE/feeds/25.12/$ARCH/packages_ci/packages.adb" >> /etc/apk/repositories.d/customfeeds.list
apk update
apk add easytier luci-app-easytier luci-i18n-easytier-zh-cn
```

For storage-constrained devices or when the embedded Web Console is not needed, replace `easytier` with `easytier-noweb`. The two core packages conflict. Update feed-installed packages with the corresponding package manager. Manual upload is for custom builds and custom binary paths.

### Update and rollback

When updating from the GitHub Pages feed, update only EasyTier packages; do not perform a bulk system upgrade. On OpenWrt 24.10:

```sh
opkg update
opkg upgrade easytier luci-app-easytier
```

On OpenWrt 25.12 and later:

```sh
apk update
apk upgrade easytier luci-app-easytier
```

If you installed `easytier-noweb`, replace `easytier` in the command with `easytier-noweb`. If the Chinese translation package is installed, you can also add `luci-i18n-easytier-zh-cn` to the update command. To roll back, choose an older ZIP from Releases that matches your device architecture and OpenWrt SDK, verify it against the Release's `SHA256SUMS`, and extract it to `/tmp/easytier-rollback/`. Make sure the directory contains only packages from that rollback. On 24.10:

```sh
mkdir -p /tmp/easytier-rollback
cd /tmp/easytier-rollback
opkg --force-downgrade install ./easytier_*.ipk ./luci-app-easytier_*.ipk
```

On 25.12 and later:

```sh
mkdir -p /tmp/easytier-rollback
cd /tmp/easytier-rollback
apk add --allow-untrusted ./easytier-[0-9]*.apk ./luci-app-easytier-*.apk
```

For `easytier-noweb`, use the matching `easytier-noweb` package file. Add the matching `.ipk` or `.apk` to the command if you also need to roll back the Chinese translation. A local APK rollback records the exact package file version. To return those packages to the feed versions, update the index and run `apk upgrade --available` for those package names only. Keep the package names in the command so other system packages are not affected.

Package rollback does not undo committed changes in `/etc/config/easytier` or `/etc/config/firewall`, and it does not restore a custom binary previously uploaded through LuCI. Back up configuration first and upload the desired custom binary separately if needed. On the first firewall configuration load after an upgrade, if `allow_router_input` is unset, a legacy `auto_config_firewall=1` migrates to enabled and any other old value migrates to disabled; a missing legacy option defaults to enabled, and an existing new option is preserved. The migration marker prevents later starts from overwriting the setting.

See the OpenWrt [opkg documentation](https://openwrt.org/docs/guide-user/additional-software/opkg) and [apk documentation](https://openwrt.org/docs/guide-user/additional-software/apk) for more command options.

## Features

- Configure EasyTier CLI options through UCI forms or edit the TOML configuration file.
- Start, stop, and supervise EasyTier Core and the Web Console with procd.
- Optionally monitor configured IPv4 targets and restart the entire EasyTier service when all targets are unreachable.
- View service state, versions, memory use, TUN interface details, connection information, and system logs.
- Manage the EasyTier network interface, firewall rules, and forwarding rules from UCI settings.
- Upload EasyTier ELF binaries or ZIP, TAR, TAR.GZ, and TGZ archives. Uploads are limited to 100 MiB; archive entries, ELF format, and EasyTier version output are checked before installation.
- Configure the Web Console, OpenID Connect, webhooks, and database path.

Plugin settings are stored in `/etc/config/easytier`; the TOML file is stored in `/etc/easytier/config.toml`. The LuCI menu is **VPN → EasyTier**.

| Task | Where to go |
| --- | --- |
| Check remote peers | On **Overview**, select **Load Peers** for the count and the first five remote peers. Select **Refresh Peers** to update this snapshot on demand. |
| Troubleshoot connections | Under **Diagnostics → Peers**, search or sort by latency or packet loss. Expand **Details** for protocols and traffic. **Copy Raw Output** copies the full response regardless of filters and sorting. |
| Configure Core | Select a startup method under **Settings → General Settings**. In CLI mode, configure listeners and NAT traversal under **Connectivity** and the WireGuard portal under **Security**. **System Integration** provides interface, firewall, and connectivity checks in all modes. |
| Access the self-hosted console | **Web Console → General Settings** previews the configured address without checking reachability. Configure sign-in under **Accounts and Sign-in**. |

In **Settings** and **Web Console**, press `Tab` to focus a tab. Use the left and right arrow keys to switch between visible tabs, or `Home` and `End` to reach the first and last tabs. Validation messages appear below the relevant field. On phones, expand a peer to see details or swipe horizontally within a wide routing table.

Start, stop, and restart on the **Overview** page affect both Core and Web. Only enabled components start. Core reads the saved TOML file on startup when enabled in Configuration File mode. Restarting from the configuration file page also restarts Web.

After editing binary paths, select **Save Binary Paths**, then review and apply the pending changes in LuCI. Check **Active installation paths** before uploading. The CLI is installed alongside Core.

Switching startup methods preserves saved network secrets, peers, and Web configuration addresses. To remove a value, clear it in the corresponding mode and save. Disabling listeners preserves port settings, omits the listener arguments, and removes the corresponding WAN firewall rules.

Before deleting the self-hosted Web database, stop the Web service, apply or discard database path changes, and back up your data. Under **Web Console → Database Maintenance**, verify the database, WAL, and SHM files listed in the confirmation dialog. With an empty path, the operation targets `/etc/easytier/et.db` and its companion files.

## Build from source

Add this repository as an OpenWrt feed:

```sh
echo "src-link easytier /path/to/luci-app-easytier" >> feeds.conf
./scripts/feeds update easytier
./scripts/feeds install -a -p easytier
make menuconfig
make package/feeds/easytier/easytier/compile V=s
make package/feeds/easytier/luci-app-easytier/compile V=s
```

Replace `easytier` with `easytier-noweb` if needed. Core packages fetch a pinned EasyTier GitHub Release asset and verify its SHA256 during the build. For a custom EasyTier version, set `EASYTIER_VERSION` and provide the corresponding asset SHA256 with `EASYTIER_HASH`.

See the [development guide](DEVELOPMENT_EN.md) for implementation and validation details. GitHub Actions builds packages for OpenWrt 24.10, 25.12, and Snapshot.

## License

This project is licensed under the [Apache License 2.0](LICENSE).
