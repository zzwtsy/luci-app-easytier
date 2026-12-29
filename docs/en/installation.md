# Installation

[Project home](../../README_EN.md) · [简体中文](../installation.md)

- Choose a [signed feed](#signed-feeds) to get updates through your package manager.
- Choose [local packages](#local-packages) for Snapshot, a specific version or an offline installation.
- Already running EasyTier? [Back up your configuration and database](upgrade.md) before upgrading.

## Check firmware and architecture

On your router, look up `DISTRIB_RELEASE` and `DISTRIB_ARCH` in `/etc/openwrt_release`. Match the full package architecture, such as `aarch64_cortex-a53`, when choosing a download.

| Firmware | Check architecture | Signed feed directory |
| --- | --- | --- |
| OpenWrt 24.10 series | `opkg print-architecture` | `feeds/24.10.8/` |
| OpenWrt 25.12 series | `apk --print-arch` | `feeds/25.12.5/` |
| Snapshot | `apk --print-arch` | Releases only |

Build targets include ARM, AArch64, MIPS, MIPSel and x86_64. Check the [release assets](https://github.com/zzwtsy/luci-app-easytier/releases) for your exact architecture. For other firmware versions, check for a matching archive first.

The plugin requires JavaScript-based LuCI, `kmod-tun`, `unzip`, `curl`, `ca-bundle`, `jsonfilter`, `flock`, `coreutils-timeout` and `resolveip`. Use the official OpenWrt feed matching your firmware for kernel modules. Check the package dependencies on your device, as they can vary across point releases sharing a feed.

## Choose packages

Most installations need `easytier` and `luci-app-easytier`. Install only one core package.

| Package | Contents |
| --- | --- |
| `easytier` | Core, CLI and the embedded Web Console on supported architectures. MIPS and MIPSel builds omit the Web binary. |
| `easytier-noweb` | Core and CLI only. Use this smaller package if storage is limited or you host the console elsewhere. |
| `luci-app-easytier` | LuCI interface, configuration and service scripts. |
| `luci-i18n-easytier-zh-cn` | Optional Simplified Chinese translation. |

## Signed feeds

For a new installation, run one of the following blocks on your router. It imports the project public key, appends a feed and installs the standard core, LuCI app and Chinese translation. If the feed is already configured, go to [Update packages](upgrade.md#update-packages).

For the smaller package, replace the standalone `easytier` package name on the last line with `easytier-noweb`. You can omit the translation package.

### OpenWrt 24.10 series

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

### OpenWrt 25.12 series

```sh
. /etc/openwrt_release
FEED_BASE=https://zzwtsy.github.io/luci-app-easytier
ARCH="$DISTRIB_ARCH"
wget -O /etc/apk/keys/easytier-apk.pem "$FEED_BASE/keys/easytier-apk.pem"
echo "$FEED_BASE/feeds/25.12.5/$ARCH/packages_ci/packages.adb" >> /etc/apk/repositories.d/customfeeds.list
apk update
apk add easytier luci-app-easytier luci-i18n-easytier-zh-cn
```

Feed URLs keep their original directory names across SDK updates. Use the exact paths above even when your firmware has a different patch number. Feeds keep only the current version. Use Releases for older versions.

## Local packages

1. Download `EasyTier-<tag>-<architecture>-<SDK>.zip` and `SHA256SUMS` from the same [project release](https://github.com/zzwtsy/luci-app-easytier/releases). Choose by architecture and firmware series. Each series uses one SDK. For example, on 25.12 choose the ZIP ending in `-25.12.<patch>.zip`. For Snapshot choose `-SNAPSHOT.zip`.
2. Run `sha256sum EasyTier-*.zip` in your download directory. Compare each digest with the entry for that filename in `SHA256SUMS`. Extract the archive only if the digest matches.
3. Open `README_PACKAGE.md` in the ZIP. Pick the command for the standard, no-web or LuCI-only installation. Upload the files it lists to `/tmp/` on the router and run the command there. Omit the translation package if you prefer.
4. For a LuCI-only installation, open **VPN → EasyTier → Overview → Program Management** to [install Core and CLI online](usage.md#update-core-and-cli-online) or [upload custom binaries](usage.md#upload-custom-binaries). The plugin does not download binaries at boot.

## Verify the installation

Refresh LuCI and open **VPN → EasyTier → Overview**. Check that Core is installed, then follow the [user guide](usage.md) to join a network. See the [FAQ](faq.md) if the menu is missing or the service fails to start.
