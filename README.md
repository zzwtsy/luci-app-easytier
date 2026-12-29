# luci-app-easytier

[![OpenWrt](https://img.shields.io/badge/OpenWrt-24.10%2B-orange.svg)](https://openwrt.org)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)
[English](README_EN.md)

在 OpenWrt 路由器上用 LuCI 配置 [EasyTier](https://github.com/EasyTier/EasyTier) 虚拟网络，查看哪些节点直连、哪些经过中继，排查延迟和丢包。

**[下载安装包](https://github.com/zzwtsy/luci-app-easytier/releases)** · [快速开始](#快速开始) · [使用指南](docs/usage.md) · [升级与回退](docs/upgrade.md) · [常见问题](docs/faq.md)

![诊断页面显示各节点的直连或中继状态、延迟、丢包率和流量](docs/image/Diagnostics.png)

<details>
<summary>查看更多界面截图（概览、设置、配置文件、Web 控制台）</summary>

截图使用 LuCI Bootstrap 深色主题，节点、流量和配置均为示例数据。

![概览中的服务状态、节点连接和程序管理](docs/image/Overview.png)

![Core 的启动方式、网络身份、虚拟地址和对等节点设置](docs/image/Settings.png)

![TOML 编辑器中的启动方式提示和未保存的更改](docs/image/ConfigurationFile.png)

![Web 控制台的端口设置和访问地址预览](docs/image/WebConsole.png)

</details>

## 主要功能

- **配置组网**　用 LuCI 表单设置网络和节点，也可以编辑 TOML 文件或连接远程配置服务器。
- **诊断连接**　搜索节点，按延迟或丢包率排序，展开查看协议、流量和 NAT 类型。
- **管理服务**　查看 Core 和 Web 的运行状态，检查并[在线更新 Core 和 CLI](docs/usage.md#在线更新-core-和-cli)。
- **管理网络访问**　配置 OpenWrt 接口、防火墙放行和转发规则。
- **自建 Web 控制台**　配置监听端口、登录方式和数据库路径。

## 快速开始

> [!WARNING]
> **升级到 Core 2.7.0 前**，请按[升级指南](docs/upgrade.md)备份 UCI 和 TOML。如果同时升级自建 Web，请备份数据库，以便在迁移后回退。

### 1. 选择安装包

在路由器上查询软件包架构，从 [Releases](https://github.com/zzwtsy/luci-app-easytier/releases) 下载与架构和固件匹配的 ZIP 及同一版本的 `SHA256SUMS`。

| OpenWrt | 包格式 | 查询架构 |
| --- | --- | --- |
| 24.10 | IPK | `opkg print-architecture` |
| 25.12 及更新版本 | APK | `apk --print-arch` |
| Snapshot | APK | `apk --print-arch` |

24.10 和 25.12 系列可通过[签名软件源](docs/installation.md#签名软件源)更新。每个系列只选用一个 SDK 构建，ZIP 文件名末尾标明实际 SDK 版本。Snapshot 仅提供下载包。

### 2. 安装 Core 和 LuCI

先[核对 ZIP 的 SHA256](docs/installation.md#本地安装包)，通过后再解压。两个核心包只能选一个。

- **中文界面或精简版**　按 ZIP 内的 `README_PACKAGE.md` 选择包含中文翻译包或精简核心包 `easytier-noweb` 的命令。
- **标准版**　将 `easytier` 和 `luci-app-easytier` 上传到路由器的 `/tmp/`。确保通配符只匹配这两个文件，按固件版本执行下面一条命令。

**OpenWrt 24.10**

```sh
opkg install /tmp/easytier_*.ipk /tmp/luci-app-easytier_*.ipk
```

**OpenWrt 25.12 及更新版本、Snapshot**

```sh
apk add --allow-untrusted /tmp/easytier-[0-9]*.apk /tmp/luci-app-easytier-*.apk
```

### 3. 加入已有网络

1. 刷新 LuCI，打开 **VPN → EasyTier → 设置 → 基本设置**，勾选 **启用 EasyTier Core**。
2. 选择 **命令行参数**，填写网络名称、网络密钥和对等节点地址，启用 DHCP 或指定虚拟 IP，然后保存并应用。
3. 回到 **概览**，确认 Core 显示 **运行中**，点击 **加载节点** 检查连接。若服务未启动，查看[启动排查步骤](docs/faq.md#概览显示-core-未安装或无法启动)。

## 文档

| 指南 | 内容 |
| --- | --- |
| [安装指南](docs/installation.md) | 架构选择、软件源配置、精简版和手动安装 |
| [使用指南](docs/usage.md) | 启动方式、节点诊断、程序上传和 Web 控制台 |
| [升级与回退](docs/upgrade.md) | 备份、配置迁移、更新和恢复旧版 |
| [常见问题](docs/faq.md) | 安装失败、服务未启动、节点无法连接 |
| [开发指南](DEVELOPMENT.md) | 源码构建、测试和发布流程 |

## 关于项目

本项目基于 [EasyTier 官方 LuCI 项目](https://github.com/EasyTier/luci-app-easytier)，使用 LuCI JavaScript、rpcd ACL 和 procd 集成 OpenWrt。构建时校验 [EasyTier 官方发布包](https://github.com/EasyTier/EasyTier/releases) 的 SHA256，服务启动时无需下载程序。

[Apache License 2.0](LICENSE)
