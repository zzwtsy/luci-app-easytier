# luci-app-easytier

[English](README_EN.md) | 简体中文

[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[![OpenWrt](https://img.shields.io/badge/OpenWrt-24.10%2B-orange.svg)](https://openwrt.org)

OpenWrt LuCI 插件，用于配置和管理 [EasyTier](https://github.com/EasyTier/EasyTier)。

## Core 2.7.0 升级说明

本分支将 LuCI 版本更新为 3.1.0，默认 Core 更新为 [v2.7.0](https://github.com/EasyTier/EasyTier/releases/tag/v2.7.0)（上游目前标记为预发布版）。升级前备份 UCI、TOML 和自建 Web 控制台数据库；Web 数据库会执行迁移，回滚 Core 时也需要恢复升级前的数据库。

- Web 配置地址改用完整 URL，例如 `udp://config-server.easytier.cn:22020/username`。已有官方账号简写会在启动时补全，保存的 UCI 值保持不变。
- 旧 WireGuard 门户 `wg://IP:PORT/CIDR` 需要改成 `wg://IP:PORT`，设置非空的网络密钥、填写独立门户私钥，并以 `NAME=IPv4/PREFIX` 逐项配置客户端。升级后重新导出客户端配置；旧地址或缺少私钥时服务会停止启动并记录迁移提示。
- TOML 的旧 `client_cidr` 字段需要改成 `[[vpn_portal_config.clients]]`；示例见仓库中的 `config.toml`。无效 TOML 会在启动前被拒绝。
- 新增的 Core、心跳和 Gateway 选项需要对应版本的二进制。Gateway 节点 URL 的协议须与 Web 服务协议一致，使用中心化网络模式，不能与 Webhook 模式同时启用。

## 界面预览

以下截图使用 LuCI Bootstrap 深色主题，节点、流量和配置均为示例数据。

![EasyTier 概览中的服务状态、节点连接和程序管理](docs/image/Overview.png)

<details>
<summary>查看设置、诊断、配置文件和 Web 控制台页面</summary>

![EasyTier Core 的启动方式、网络身份、虚拟地址和对等节点设置](docs/image/Settings.png)

![EasyTier 诊断中的节点延迟、丢包率和展开的连接详情](docs/image/Diagnostics.png)

![EasyTier TOML 编辑器中的启动方式提示和未保存的更改](docs/image/ConfigurationFile.png)

![EasyTier Web 控制台的端口设置和访问地址预览](docs/image/WebConsole.png)

</details>

## 与上游项目的区别

本项目基于 [EasyTier 官方 LuCI 项目](https://github.com/EasyTier/luci-app-easytier)，面向 OpenWrt 24.10 及以上版本。EasyTier Core 使用 [官方发布版](https://github.com/EasyTier/EasyTier/releases)，本项目主要维护 OpenWrt 侧的 LuCI 集成、服务管理和软件包构建与分发。

- **LuCI 与平台支持：** 使用 LuCI JavaScript 页面和 rpcd ACL，目标为 OpenWrt 24.10、25.12 及更新版本。上游项目以 LuCI Lua 旧架构为主，并列出 OpenWrt 18.06 至 26.x 的支持范围。
- **构建与分发：** 按目标架构固定 EasyTier 版本并在构建时校验 SHA256；另提供带签名的 IPK/APK 软件源。设备通过包管理器更新核心程序，服务启动时不会联网下载程序。
- **运行维护：** 可选检查配置的 IPv4 目标，全部目标都不可达时重启整个 EasyTier 服务。

UCI 配置、TOML 编辑、节点诊断、程序上传和 Web 控制台管理等使用场景与上游项目有重合；本项目的主要差异在 OpenWrt 集成方式和软件包维护流程。

## 支持范围

- OpenWrt 24.10、25.12 及更新版本，包括 Snapshot。
- EasyTier 提供 Linux 发布包的 OpenWrt 架构：ARM、AArch64、MIPS、MIPSel 和 x86_64。实际可用包以对应设备架构构建结果为准。
- 使用 LuCI JavaScript 前端、rpcd ACL 和 procd 服务管理，不支持旧版 LuCI Lua 页面。

## 安装

从项目 Releases 下载与设备架构和 OpenWrt 版本匹配的安装包。24.10 使用 IPK，25.12 及更新版本使用 APK。核心程序包和 LuCI 插件需要分别安装：

OpenWrt 24.10：

```sh
opkg install /tmp/easytier_*.ipk /tmp/luci-app-easytier_*.ipk
```

OpenWrt 25.12 及更新版本：

```sh
apk add --allow-untrusted /tmp/easytier-[0-9]*.apk /tmp/luci-app-easytier-*.apk
```

`easytier` 包含 `easytier-core`、`easytier-cli` 和架构支持时的内嵌 Web 控制台。存储空间有限或不需要内嵌 Web 控制台时，使用 `easytier-noweb` 替代；两个核心包不能同时安装。

也可以只安装 `luci-app-easytier`，然后在 **VPN → EasyTier → 概览** 页面的程序管理区安装自定义构建。插件不会在设备启动或服务启动时联网下载程序。

### 从 GitHub Pages 软件源安装

签名包当前使用固定的 OpenWrt 24.10.8 和 25.12.5 SDK 构建。24.10.8 软件源地址保持不变；25.12 系列统一使用 `feeds/25.12/`，软件源目录与 SDK 版本独立维护。每个软件源和架构只保留当前 EasyTier 包；较早版本仍可从 Releases 下载，归档名称保留具体 SDK 版本。Snapshot 仅通过 Releases 提供安装包，不发布稳定软件源。

请使用与设备匹配的 OpenWrt 包架构。24.10 可运行 `opkg print-architecture` 查看架构；25.12 及更新版本可运行 `apk --print-arch`。25.12 系列地址不保证任意补丁版本均兼容，安装前仍需核对用户态包依赖并验证运行情况；`kmod-tun` 应由与设备固件匹配的官方软件源提供。其他版本请使用 Releases 中对应的安装包。

已配置的 `feeds/25.12.5/` 地址继续作为兼容入口，提供与 `feeds/25.12/` 相同的当前软件包；它不表示构建 SDK 永久固定为 25.12.5。新安装请使用下面的系列地址。

OpenWrt 24.10.8：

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

OpenWrt 25.12 系列：

```sh
. /etc/openwrt_release
FEED_BASE=https://zzwtsy.github.io/luci-app-easytier
ARCH="$DISTRIB_ARCH"
wget -O /etc/apk/keys/easytier-apk.pem "$FEED_BASE/keys/easytier-apk.pem"
echo "$FEED_BASE/feeds/25.12/$ARCH/packages_ci/packages.adb" >> /etc/apk/repositories.d/customfeeds.list
apk update
apk add easytier luci-app-easytier luci-i18n-easytier-zh-cn
```

空间有限或不需要内嵌 Web 控制台时，将 `easytier` 替换为 `easytier-noweb`。两个核心包互相冲突。软件源安装的程序通过对应的包管理器更新；手动上传适用于自定义构建或自定义程序路径。

### 升级与回退

从 GitHub Pages 软件源更新时，只更新 EasyTier 相关包，不要对整个系统执行批量升级。OpenWrt 24.10：

```sh
opkg update
opkg upgrade easytier luci-app-easytier
```

OpenWrt 25.12 及更新版本：

```sh
apk update
apk upgrade easytier luci-app-easytier
```

如果安装的是 `easytier-noweb`，将命令中的 `easytier` 换成 `easytier-noweb`。如果已安装中文翻译包，也可将 `luci-i18n-easytier-zh-cn` 加入更新命令。回退时，从项目 Releases 选择与设备架构和 OpenWrt SDK 匹配的旧版 ZIP，先按 Release 中的 `SHA256SUMS` 校验归档，再解压到 `/tmp/easytier-rollback/`，并确保该目录只包含这次回退的包。24.10 使用：

```sh
mkdir -p /tmp/easytier-rollback
cd /tmp/easytier-rollback
opkg --force-downgrade install ./easytier_*.ipk ./luci-app-easytier_*.ipk
```

25.12 及更新版本使用：

```sh
mkdir -p /tmp/easytier-rollback
cd /tmp/easytier-rollback
apk add --allow-untrusted ./easytier-[0-9]*.apk ./luci-app-easytier-*.apk
```

使用 `easytier-noweb` 时，将核心包文件改为对应的 `easytier-noweb` 文件。如果回退中文翻译包，也将它的 `.ipk` 或 `.apk` 加到安装命令中。APK 从本地文件回退后会记录该文件的精确版本；要恢复为软件源版本，可更新索引并对这些指定包执行 `apk upgrade --available`。不要省略包名，以免影响其他系统软件。

包回退不会撤销已提交的 `/etc/config/easytier` 或 `/etc/config/firewall` 变更，也不会恢复之前通过 LuCI 上传的自定义程序；需要时请先备份配置并单独上传所需程序。升级后首次加载防火墙配置时，如果 `allow_router_input` 尚未设置，旧 `auto_config_firewall=1` 会迁移为启用，其他旧值迁移为关闭；旧选项缺失时按启用处理，已有新选项会保留。迁移标记会阻止后续启动再次覆盖设置。

更多命令选项见 OpenWrt 的 [opkg 文档](https://openwrt.org/docs/guide-user/additional-software/opkg) 和 [apk 文档](https://openwrt.org/docs/guide-user/additional-software/apk)。

## 功能

- 使用 UCI 表单配置 EasyTier 命令行参数，或编辑 TOML 配置文件。
- 使用 procd 启动、停止和监控 EasyTier Core 与 Web 控制台。
- 可按配置的 IPv4 目标检查连通性。全部目标不可达时重启整个 EasyTier 服务。
- 查看服务状态、版本、内存占用、TUN 接口信息、连接信息和系统日志。
- 根据 UCI 配置管理 EasyTier 网络接口、防火墙规则和转发规则。
- 手动上传 EasyTier ELF 程序或 ZIP、TAR、TAR.GZ、TGZ 压缩包。上传大小上限为 100 MiB；安装前会校验归档成员、ELF 文件和 EasyTier 版本信息。
- 配置 Web 控制台、OpenID Connect、Webhook 和数据库路径。

插件配置保存在 `/etc/config/easytier`，TOML 配置保存在 `/etc/easytier/config.toml`。LuCI 菜单位于 **VPN → EasyTier**。

| 任务 | 操作入口 |
| --- | --- |
| 查看远端节点 | 在 **概览** 点击 **加载节点**，查看总数和前 5 个远端节点。节点数据按需查询，点击 **刷新节点** 更新。 |
| 排查连接问题 | 在 **诊断 → 对等节点** 搜索节点，按延迟或丢包率排序，展开详情查看协议和流量。**复制原始输出** 会复制完整的查询结果，不受筛选和排序影响。 |
| 配置 Core | 在 **设置 → 基本设置** 选择启动方式。命令行模式下可在 **网络连接** 配置监听与穿透，在 **安全** 配置 WireGuard 门户。所有模式均可在 **系统集成** 管理接口、防火墙和连通性检查。 |
| 访问自建控制台 | 在 **Web 控制台 → 基本设置** 预览配置的访问地址。预览不会检查服务是否可达。登录方式在 **账户与登录** 中设置。 |

在 **设置** 和 **Web 控制台** 中，按 `Tab` 将焦点移到标签页，使用左右方向键切换可见标签，按 `Home` 或 `End` 跳转到首尾。校验提示显示在对应字段下方。手机上的节点详情可直接展开，较宽的路由表可在表格内横向滑动。

**概览**中的启动、停止和重启同时影响 Core 与 Web，启动时只运行已启用的组件。TOML 文件保存后，只有已启用的 Core 使用配置文件模式时才会读取它。该页面的重启按钮也会重启 Web 服务。

修改程序路径后，先点击**保存程序路径**，再核对并应用 LuCI 待生效的更改。上传前请确认**当前生效的安装路径**。CLI 与 Core 安装在同一目录。

切换启动方式会保留已保存的网络密钥、节点和 Web 配置地址等选项。要移除这些值，请在对应模式下清空并保存。关闭监听后，插件会保留端口设置，停止传递这些监听参数，并清理对应的 WAN 放行规则。

删除自建 Web 数据库前，请先停止 Web 服务，应用或撤销数据库路径的更改，并备份数据。在 **Web 控制台 → 数据库维护** 中核对确认框列出的数据库、WAL 和 SHM 文件。路径留空时，删除目标为 `/etc/easytier/et.db` 及其附属文件。

## 从源码构建

将本仓库作为 OpenWrt feed：

```sh
echo "src-link easytier /path/to/luci-app-easytier" >> feeds.conf
./scripts/feeds update easytier
./scripts/feeds install -a -p easytier
make menuconfig
make package/feeds/easytier/easytier/compile V=s
make package/feeds/easytier/luci-app-easytier/compile V=s
```

按需将 `easytier` 替换为 `easytier-noweb`。程序包从 EasyTier GitHub Release 获取固定版本资产，并在构建时校验 SHA256。构建自定义 EasyTier 版本时，需通过 `EASYTIER_VERSION` 指定版本，并通过 `EASYTIER_HASH` 提供该资产的 SHA256。

更多开发约定和验证方式见 [开发指南](DEVELOPMENT.md)。GitHub Actions 构建 OpenWrt 24.10、25.12 和 Snapshot 包。

## 许可证

本项目使用 [Apache License 2.0](LICENSE)。
