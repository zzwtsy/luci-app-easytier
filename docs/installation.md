# 安装指南

[项目首页](../README.md) · [English](en/installation.md)

- 希望以后用包管理器更新，选择[签名软件源](#签名软件源)。
- 使用 Snapshot、需要特定版本或要离线安装，选择[本地安装包](#本地安装包)。
- 已安装旧版，先按[升级指南](upgrade.md)备份配置和数据库。

## 确认固件和架构

在路由器上查看 `/etc/openwrt_release` 中的 `DISTRIB_RELEASE` 和 `DISTRIB_ARCH`。下载时使用完整的软件包架构名，例如 `aarch64_cortex-a53`。

| 固件 | 查询架构 | 签名软件源目录 |
| --- | --- | --- |
| OpenWrt 24.10 系列 | `opkg print-architecture` | `feeds/24.10.8/` |
| OpenWrt 25.12 系列 | `apk --print-arch` | `feeds/25.12.5/` |
| Snapshot | `apk --print-arch` | 仅提供 Release 安装包 |

构建目标涵盖 ARM、AArch64、MIPS、MIPSel 和 x86_64。可用架构以[发布页](https://github.com/zzwtsy/luci-app-easytier/releases)中的文件为准。其他固件版本请先确认有匹配的安装包。

插件依赖 JavaScript 版 LuCI、`kmod-tun`、`unzip`、`curl`、`ca-bundle`、`jsonfilter`、`flock`、`coreutils-timeout` 和 `resolveip`。请从与当前固件匹配的 OpenWrt 官方源安装内核模块。即使软件源目录相同，不同补丁版本的依赖也可能不同，安装前请核对兼容性。

## 选择软件包

通常安装 `easytier` 和 `luci-app-easytier` 即可。两个核心包互斥。

| 软件包 | 用途 |
| --- | --- |
| `easytier` | 标准核心包，含 Core、CLI 和架构支持的内嵌 Web 控制台。MIPS 和 MIPSel 构建不含 Web 程序。 |
| `easytier-noweb` | 精简核心包，仅含 Core 和 CLI。存储有限或不在本机托管控制台时可选。 |
| `luci-app-easytier` | LuCI 界面、配置和服务脚本。 |
| `luci-i18n-easytier-zh-cn` | 可选的简体中文翻译。 |

## 签名软件源

首次配置时，在路由器上选用下面一组命令。它们会导入项目公钥、追加软件源并安装标准核心包、插件和中文翻译。已添加过软件源的设备请直接[更新软件包](upgrade.md#更新软件包)。

如需精简版，只将最后一行中的独立包名 `easytier` 换成 `easytier-noweb`。

### OpenWrt 24.10 系列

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

### OpenWrt 25.12 系列

```sh
. /etc/openwrt_release
FEED_BASE=https://zzwtsy.github.io/luci-app-easytier
ARCH="$DISTRIB_ARCH"
wget -O /etc/apk/keys/easytier-apk.pem "$FEED_BASE/keys/easytier-apk.pem"
echo "$FEED_BASE/feeds/25.12.5/$ARCH/packages_ci/packages.adb" >> /etc/apk/repositories.d/customfeeds.list
apk update
apk add easytier luci-app-easytier luci-i18n-easytier-zh-cn
```

软件源沿用首次发布时的目录名。即使构建 SDK 已更新，仍使用上面的固定地址，无需按设备的补丁号替换目录名。软件源只保留当前版本，旧版请从 Releases 下载。

## 本地安装包

1. 从[项目发布页](https://github.com/zzwtsy/luci-app-easytier/releases)下载 `EasyTier-<标签>-<架构>-<SDK>.zip` 和同一版本的 `SHA256SUMS`。按架构和固件系列选包，每个系列只提供一个 SDK 构建。例如，25.12 系列选择以 `-25.12.<补丁号>.zip` 结尾的文件。Snapshot 选择 `-SNAPSHOT.zip`。
2. 在下载目录运行 `sha256sum EasyTier-*.zip`，逐个与 `SHA256SUMS` 中同名文件的摘要比对。只有校验一致才解压。
3. 打开 ZIP 中的 `README_PACKAGE.md`，选择标准版、精简版或仅安装 LuCI 对应的命令。将该命令列出的文件上传到路由器的 `/tmp/`，在路由器上执行命令。无需中文翻译时可去掉翻译包参数。
4. 若只安装了 LuCI，在 **VPN → EasyTier → 概览 → 程序管理** [在线安装 Core 和 CLI](usage.md#在线更新-core-和-cli)，或[上传自定义程序](usage.md#上传自定义程序)。插件不会在开机时自动下载程序。

## 检查安装结果

刷新 LuCI，打开 **VPN → EasyTier → 概览**。确认 Core 已安装，再按[使用指南](usage.md)加入网络。安装后看不到菜单或无法启动时，参阅[常见问题](faq.md)。
