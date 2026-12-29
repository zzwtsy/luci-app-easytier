# 升级与回退

[项目首页](../README.md) · [English](en/upgrade.md)

本分支使用 LuCI 插件 3.1.0，[默认 Core 版本](../version.mk)为 2.7.0。请在 [Core 2.7.0 发布页](https://github.com/EasyTier/EasyTier/releases/tag/v2.7.0)核对变更说明和预发布标注。

## 升级前备份

如果通过 EasyTier 远程管理路由器，请先准备其他登录方式。在概览页停止服务会同时停止 Core 和 Web。

1. 记下当前版本、程序路径和已安装的核心包（`easytier` 或 `easytier-noweb`）。如果准备[在线更新 Core 和 CLI](usage.md#在线更新-core-和-cli)，先将当前的 `easytier-core` 和 `easytier-cli` 一起备份到设备外。
2. 将 UCI 配置 `/etc/config/easytier`、`/etc/config/firewall` 和 TOML 文件 `/etc/easytier/config.toml` 备份到设备外。
3. 如果同时升级自建 Web 控制台，核对数据库路径 `web_db_path`，留空时默认为 `/etc/easytier/et.db`。停止 Web 服务后，一起备份数据库和仍存在的 `-wal`、`-shm` 文件。

**回退自建 Web 时需要恢复迁移前的数据库。** LuCI 在线更新只替换 Core 和 CLI。若要升级自建 Web，请单独[更新含 Web 的软件包](#更新软件包)或[上传 Web 程序](usage.md#上传自定义程序)。

## 升级到 Core 2.7.2

- **DNS**　`--accept-dns true` 和 `--tld-dns-zone` 仍可使用。保留现有 UCI 选项 `accept_dns` 和 `tld_dns_zone` 即可。新建 TOML 配置时，建议用 `dns.domain` 设置 Magic DNS 域名。
- **命令行模式**　Core 2.7.1 起可添加[本机静态 DNS 记录](usage.md#添加本机静态-dns-记录)，2.7.2 起可给[端口转发加备注](usage.md#给端口转发加备注)。启用任一功能前，移除附加参数中的 `-c`、`--config-file` 和 `--config-dir`。降级后原有转发仍生效，暂时忽略不支持的记录或备注。局域网解析需[手动配置 dnsmasq](usage.md#让局域网设备通过-dnsmasq-解析)。
- **自建 Web**　[OIDC 额外受众](usage.md#指定-oidc-额外受众)需 Web 2.7.2 及以上。在线更新 Core 和 CLI 会保留原有 Web 程序，请单独核对 Web 版本。
- **DERP**　启用前，请先将同一 OSPF 拓扑内的所有节点升级到支持 DERP 的版本。逐台升级期间保持 DERP 关闭。详见[官方滚动升级指南](https://github.com/EasyTier/EasyTier/blob/v2.7.2/docs/overlay-peers.md#rolling-upgrades)。

## 迁移到 Core 2.7.0

已完成迁移可跳到[更新软件包](#更新软件包)。从 2.7.0 之前的版本直接升级到 2.7.2 时，仍需按下文核对正在使用的功能。Core、心跳和 Gateway 选项需要匹配版本的程序，使用自定义路径时请核对该路径下的实际版本。

### WireGuard 门户和 TOML

- 命令行模式下，在 **设置 → 基本设置** 填写非空网络密钥。在 **设置 → 安全** 将 `wg://IP:PORT/CIDR` 改为 `wg://IP:PORT`，填写专用的 WireGuard 私钥（32 字节，使用 Base64 编码）。按 `NAME=IPv4/PREFIX` 逐项添加客户端，例如 `client1=10.14.14.1/24`。
- 配置文件模式下，参照 [config.toml 示例](../luci-app-easytier/root/etc/easytier/config.toml)填写门户私钥，将旧的 `client_cidr` 改为每个客户端一个 `[[vpn_portal_config.clients]]` 配置块。示例中的门户设置默认已注释。

命令行模式仍使用旧地址或缺少私钥时，Core 会拒绝启动并记录原因。配置文件模式会在启动前校验 TOML，校验失败时 Core 不会启动。迁移后请重新导出客户端配置。

### Web 配置和自建控制台

Core 使用 Web 配置时，请填写完整地址，例如 `udp://config-server.easytier.cn:22020/username`。已有的官方账号简写会在启动时自动补全，UCI 中保存的原值不变。

自建 Web 控制台启用 Gateway 时，需使用中心化网络模式并关闭 Webhook。网关对等节点地址的 `udp://` 或 `tcp://` 必须与 Web 服务协议一致。

### 连通性检测的 IPv4 目标

启用检测后，在 **设置 → 系统集成 → 检测 IP** 逐项核对 `checkip`。每项应为四段十进制 IPv4 地址，每段为 0–255，例如 `10.0.0.1`。请修正含前导零的地址、缩写和带掩码的地址，如 `010.0.0.1`、`10.0.1`、`10.0.0.1/24`。

LuCI 保存时会检查已有条目和输入框中的新值。后台检测会跳过无效条目。没有有效目标或缺少 `ping` 时不会触发重启。只有至少一个目标有效且所有有效目标都不可达时，检测程序才会重启整个 EasyTier 服务，包括已启用的 Web 控制台。

## 更新软件包

已配置 GitHub Pages 软件源时，只更新 EasyTier 相关包，避免批量升级系统。使用 `easytier-noweb` 时，将命令中的 `easytier` 换成 `easytier-noweb`。已安装中文翻译包时，可在升级命令末尾加上 `luci-i18n-easytier-zh-cn`。

### OpenWrt 24.10

```sh
opkg update
opkg upgrade easytier luci-app-easytier
```

### OpenWrt 25.12 系列

```sh
apk update
apk upgrade easytier luci-app-easytier
```

Snapshot 没有稳定软件源。使用 Snapshot 或本地安装包时，请从[项目发布页](https://github.com/zzwtsy/luci-app-easytier/releases)下载对应版本，按[安装指南](installation.md)更新。

## 升级后核对服务和防火墙

在 **VPN → EasyTier → 概览** 核对程序版本和已启用组件的运行状态。使用自动防火墙管理时，在 **设置 → 系统集成** 确认是否允许 EasyTier 节点访问路由器服务。

首次加载防火墙配置时，插件保留已有的 `allow_router_input`。若该项尚未设置，旧的 `auto_config_firewall` 为 `1`、为空或缺失时启用访问，其他值关闭访问。插件会提交 UCI 配置并写入 `firewall_input_migration_version=1`，后续启动不会重复迁移。

## 回退到旧版本

**如果已启用 DERP**，在降级任一节点或接入旧版节点前，先在所有节点停用 DERP，等待 OSPF 在整个拓扑中撤销所有相关邻接关系。

如果只在 LuCI 中在线更新了 Core 和 CLI，请核对程序路径，按[上传自定义程序](usage.md#上传自定义程序)的步骤恢复备份的两个文件，再手动重启。安装成功后的兼容性问题不会触发自动回退。通过包管理器升级的设备可按以下步骤回退软件包。

### 准备并核对旧版安装包

1. 软件源只保留当前版本。从[项目发布页](https://github.com/zzwtsy/luci-app-easytier/releases)下载与设备架构及 OpenWrt SDK 匹配的旧版 ZIP，用同一版本的 `SHA256SUMS` 校验归档。校验失败时请停止操作。
2. 在设备上创建回退目录，确认目录为空。如果已有文件，请先移走，避免混用版本。

```sh
mkdir -p /tmp/easytier-rollback
ls -la /tmp/easytier-rollback
```

将校验通过的 ZIP 解压到该目录，再进入目录核对文件。

```sh
cd /tmp/easytier-rollback
pwd
ls -la
```

确认当前目录为 `/tmp/easytier-rollback`，其中的安装包均来自本次归档。保持在同一终端和目录中，按系统版本执行下面一条命令。

### 安装旧版软件包

使用 `easytier-noweb` 时，将核心包参数换成对应的 `./easytier-noweb_*.ipk` 或 `./easytier-noweb-*.apk`。两个核心包不能同时安装。需要回退中文翻译时，将对应的 `.ipk` 或 `.apk` 文件名加到命令末尾。

**OpenWrt 24.10**

```sh
opkg --force-downgrade install ./easytier_*.ipk ./luci-app-easytier_*.ipk
```

**OpenWrt 25.12 及更新版本、Snapshot**

```sh
apk add --allow-untrusted ./easytier-[0-9]*.apk ./luci-app-easytier-*.apk
```

### 恢复数据和配置

回退软件包不会撤销已提交的 EasyTier 和防火墙 UCI 变更，也不会恢复通过 LuCI 上传的自定义程序。按需恢复升级前的 UCI 和 TOML，重新上传对应版本的程序。使用自建控制台时，确保 Web 已停止，再恢复升级前的数据库及其配套文件，避免混用不同版本的数据库文件。启动服务后检查版本与连接。

本地 APK 回退会记录安装文件的精确版本。以后要恢复到软件源版本，先运行 `apk update`，再运行 `apk upgrade --available easytier luci-app-easytier`。按实际安装情况替换或补充包名，切勿省略包名。

更多选项见 OpenWrt 的 [opkg 文档](https://openwrt.org/docs/guide-user/additional-software/opkg)和 [apk 文档](https://openwrt.org/docs/guide-user/additional-software/apk)。
