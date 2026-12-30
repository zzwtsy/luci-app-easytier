# 开发指南

[项目首页](README.md) · [English](DEVELOPMENT_EN.md)

## 目标平台与结构

目标平台为 OpenWrt 24.10、25.12 及更新版本。LuCI 页面使用原生 JavaScript 模块，系统服务由 `/etc/rc.common` 和 procd 管理。下列路径相对于 `luci-app-easytier/`。

```text
htdocs/luci-static/resources/view/easytier/   概览、Core 设置、诊断、TOML 和 Web 页面
htdocs/luci-static/resources/easytier/
  common.js                                   RPC 调用、服务状态确认与操作反馈
  settings.js                                 Core 和 Web 表单分组、键盘导航、版本比较和地址校验
  cli_validation.js                           DHCP、DERP、DNS 记录、转发备注和参数冲突校验
  program.js                                  概览中的程序路径与上传管理
  update.js                                   Core 和 CLI 版本检查、安装确认与进度
  peers.js                                    概览和诊断共用的节点解析与摘要
  diagnostic.js                               诊断查询列表、请求与结果解析
  diagnostic_table.js                         诊断表格、筛选、排序与详情
  easytier.css                                页面共用样式
root/usr/share/luci/menu.d/                   LuCI 菜单
root/usr/share/rpcd/acl.d/                    最小权限规则
root/usr/libexec/easytier/                    rpc 查询、manage 管理操作、update 更新任务、watchdog 连通性检查
root/etc/init.d/easytier                      procd 入口，加载防火墙和服务模块
root/usr/share/easytier/
  service.sh                                  UCI 加载、共用参数处理、网络与服务编排
  service-core.sh                             Core 预检、CLI/TOML/Web 三种启动方式
  service-cli.sh                              检查命令行新选项的版本与取值，组装 DHCP、DERP 和传输参数
  service-overlay.sh                          生成并校验命令行模式下的静态 DNS 记录和转发备注
  service-web.sh                              自建 Web 控制台的预检、参数与启动
  firewall.sh                                 UCI 网络与防火墙规则管理
  manage-upload.sh                            上传校验、程序暂存、替换与回滚
  update-release.sh                           官方发布信息、架构匹配和下载校验
  update-install.sh                           安装路径检查、版本比对和 Core/CLI 安装
```

## 跨文件改动地图

从下表找到改动涉及的模块及回归检查。`tests/`、`scripts/` 和构建文件的路径相对于仓库根目录。

| 改动 | 同步核对 | 相关检查 |
| --- | --- | --- |
| Core 或 Web 设置 | `config.js` 或 `web.js`、`settings.js`、`root/etc/config/easytier` 默认值、`service.sh` 和对应的 `service-core.sh` 或 `service-web.sh`。命令行选项还涉及 `cli_validation.js` 和 `service-cli.sh`，网络规则涉及 `firewall.sh` | `npm run test:luci`、`npm run test:runtime` |
| 命令行模式的静态 DNS 和转发备注 | `config.js`、`cli_validation.js`、`service-overlay.sh`、`service-cli.sh`、`service-core.sh` | `tests/luci/config.test.mjs`、`tests/runtime/service-core.test.sh`、`npm run test:browser` |
| TOML 与机器 ID | `toml.js`、`service-core.sh`、文件路径和方法 ACL | `tests/luci/toml.test.mjs`、`tests/runtime/service-core.test.sh` |
| 概览与程序安装 | `status.js`、`program.js`、`manage`、`manage-upload.sh` | `tests/luci/program.test.mjs`、`tests/runtime/manage-upload.test.sh` |
| 在线更新 Core 和 CLI | `program.js`、`update.js`、`manage`、`rpc`、`update`、`update-release.sh`、`update-install.sh`、`manage-upload.sh` 与 ACL | `npm run test:luci`、`npm run test:contracts`、`npm run test:runtime` |
| 节点与诊断 | `diagnostics.js`、`diagnostic.js`、`diagnostic_table.js`、`peers.js` 和概览中的节点摘要 | `tests/luci/diagnostics.test.mjs`、`tests/luci/status.test.mjs` |
| RPC 查询或管理操作 | 调用页面、`common.js`、`rpc` 或 `manage` 的操作白名单、`root/usr/share/rpcd/acl.d/luci-app-easytier.json` 的精确权限 | `npm run test:contracts` |
| 包版本、校验和或构建目标 | `version.mk`、`config/build-targets.json`、共享检查脚本及 `.github/workflows/`。避免在工作流中重复维护目标列表 | `python3 -m scripts.build.targets check`、`tests/packages/package-hashes.test.sh`、`tests/packages/arch-mapping.test.sh` |
| 安装和回退说明 | 两份 README、`docs/` 和 `docs/en/` 下的对应指南、`.github/pages/index.html` 及 `.github/README_PACKAGE.md.in` | `python3 -m unittest tests.tooling.test_package_artifacts` |

页面测试通过 `tests/lib/luci/loader.mjs` 加载视图和本地依赖。服务与防火墙测试共用 `tests/lib/shell/uci.sh` 模拟 UCI。

## 本地检查与测试分组

在 Linux 主机上准备 Node.js 24、npm、Python 3.10+、Bash 5、GNU Make、ShellCheck、ripgrep、GNU gettext、tar、gzip 和 unzip。在仓库根目录运行以下命令。

```sh
npm ci
npm run check
```

`npm run lint` 单独运行静态检查。`npm test` 运行下面五组主机测试。`npm run check` 依次执行两者。PR 在最低支持版本 Python 3.10 上运行主机检查。

新增测试放在对应目录，使用 `*.test.mjs`、`*.test.sh` 或 `test_*.py` 命名，入口会递归发现这些文件。新增分组时同步更新 `scripts/check.sh` 的 `groups`。完整检查会拒绝分组外的测试、空分组和缺少执行权限的服务及 CI 入口。公共模拟放在 `tests/lib/`，样本放在 `tests/fixtures/`。

| 命令 | 目录 | 覆盖范围 |
| --- | --- | --- |
| `npm run test:luci` | `tests/luci/` | 视图、表单、节点、上传与交互 |
| `npm run test:runtime` | `tests/runtime/` | Core、Web、服务启停、网络提交、Watchdog 和安装回滚 |
| `npm run test:contracts` | `tests/contracts/` | LuCI 请求、实际 CLI 参数、管理操作与精确权限 |
| `npm run test:packages` | `tests/packages/` | 架构映射、包摘要与互斥关系，Makefile 样本位于 `make/` |
| `npm run test:tooling` | `tests/tooling/` | 检查入口、翻译、构建矩阵、软件源与发布工具 |

`scripts/checks/` 负责静态与翻译检查，`scripts/build/` 负责目标清单和软件包识别，`scripts/release/` 负责发布条件、索引、归档和软件源。`.github/actions/` 复用主机检查及 SDK 构建步骤。`npm run check:abi` 单独下载并校验上游 ARM 资产，需安装 curl、sha256sum 和 readelf。

### 可选的浏览器回归与截图

准备包含 `luci-base` 和 Bootstrap 主题的 LuCI 源码、Playwright 和 Chromium。脚本默认从 `../openwrt/feeds/luci` 加载 LuCI，使用本地的 `playwright` 模块及其 Chromium。也可指定 `PLAYWRIGHT` 为已安装模块的绝对路径，`CHROME` 为浏览器可执行文件。常规检查不需要这些依赖。

```sh
LUCI_ROOT=/path/to/luci BROWSER_OUTPUT=/tmp/easytier-pages npm run test:browser
```

浏览器在拦截的本地域名 `luci.test` 上加载五个真实页面，模拟 UCI、文件和 RPC，检查中英文、桌面和手机布局、表单保存、校验与焦点。仅设置 `BROWSER_OUTPUT` 时才生成截图。核对 `zh-CN/1024/` 下的图片后再更新 `docs/image/`。

## LuCI 页面与权限

- 页面通过 LuCI 原生模块访问 UCI、文件和固定辅助程序，不增加前端框架或构建步骤。
- ACL 仅开放插件 UCI 配置、必要的配置文件、固定辅助程序操作、指定服务动作和固定上传目标。
- 辅助程序必须自行校验参数。不要把页面输入拼接到 shell 命令中，也不要通过 `eval`、`sh -c` 或通配命令开放任意执行能力。
- 新增文件读写时，同时检查文件路径 ACL 和 `ubus.file` 方法权限；删除文件需要 `remove` 权限。

## 翻译维护

JavaScript 文案在定义处使用 `_()` 或 `N_()` 标记字符串字面量。检查脚本还提取菜单和 ACL JSON 的 `title`、`description`，以及 `manage`、`update`、`manage-upload.sh` 中 `error` 和 `success` 的固定回复。后者由 `common.js` 翻译。更新任务的进度和错误码在 `update.js` 中映射为界面文案。

改动文案时同步更新 `po/templates/easytier.pot` 和 `po/zh_Hans/easytier.po`。第一条命令检查两个文件中缺失或不再使用的词条。中文译文不能为空或标记为 `fuzzy`，占位符的数量、格式和顺序须与原文一致。第二条命令运行检查脚本的单元测试。

```sh
python3 -m scripts.checks.translations
python3 -m unittest tests/tooling/test_translations.py
```

## 服务管理

- 前台程序作为 procd 命令直接启动；不要用 shell 后台符号、`nohup` 或进程名匹配来托管服务。
- `service.sh` 加载配置后依次检查 Core 和自建 Web 控制台的启用状态，启动已启用的组件，最后提交网络与防火墙变更。`tests/runtime/service.test.sh` 按 init 脚本列出的路径和顺序加载这些模块。
- UCI 选项以独立参数传递，列表值按条追加。Core 监听参数和 WAN 规则共用 `cli_listeners_enabled` 判断，新增监听协议时两处都要检查。
- 网络接口开关和防火墙规则开关各自管理自己的 UCI 条目。规则值变为空或无效时要删除旧条目，不能继续放行旧端口。
- 服务启动时只使用本地程序。在线检查和安装均由用户在 LuCI 发起，不设定时任务，不自动重启。

Watchdog 只探测四段十进制 IPv4 地址，忽略带前导零、掩码或越界的地址。只有存在有效目标且全部不可达才请求重启。启用检测后，LuCI 保存时会校验已保存的地址和正在输入的地址。关闭检测时保留原有配置。两端共用 `tests/fixtures/watchdog-targets.txt`，测试会拦截网络和服务操作。

## 设备上的程序安装

[在线更新](docs/usage.md#在线更新-core-和-cli)使用独立的 procd 一次性任务，避免下载占用 LuCI 的 RPC 请求。`manage` 负责 `check-update` 和 `install-update`，`rpc` 用 `update-status` 返回进度。ACL 只开放这些固定操作，官方 ZIP 地址和校验值由设备端确定。

`update-release.sh` 按 `/etc/openwrt_release` 的 `DISTRIB_ARCH` 选择 ZIP，架构映射须与 `easytier/arch.mk` 保持一致。路由器始终直连 GitHub 官方 API 获取稳定版标签、文件大小和 SHA256。校验通过后，仅将 Core 和 CLI 安装到已生效的路径，保留 Web、LuCI 和包管理器记录。设备端依赖见[安装指南](docs/installation.md#确认固件和架构)。

ZIP 默认直连 GitHub，也可通过 `https://gh-proxy.org/` 或[自定义加速地址](docs/usage.md#自定义加速地址)获取。LuCI 只在当前页面保留自定义 HTTPS 前缀，不写入 UCI。设备端独立校验前缀，补齐末尾的 `/` 后拼接完整的官方 ZIP 地址。自定义代理域名通过 `resolveip` 解析，下载时固定使用校验通过的公网 IP，禁止跟随重定向。

在线更新与手动上传共用安装锁。手动上传只接受支持的 EasyTier 文件名。先校验归档成员路径，再解压至临时区。安装前暂存所有目标，检查 ELF 文件头并限时核对版本输出。替换失败时恢复原文件，安装成功后由用户决定何时重启。

## 核心程序包

`easytier/Makefile` 与 `easytier-noweb/Makefile` 共用 `easytier/common.mk`。包使用 OpenWrt 的下载和校验流程，资产名采用上游 Release 命名 `easytier-linux-<arch>-v<version>.zip`。

- `EASYTIER_VERSION` 默认取 `version.mk` 中的 `EASYTIER_DEFAULT_VERSION`。
- 自定义核心版本必须同时设置 `EASYTIER_VERSION` 和该资产的 `EASYTIER_HASH`；缺少摘要时构建应失败。
- 发布构建使用固定的 SHA256 验证上游归档，并将程序直接打入软件包。设备上的在线更新不改变构建基线。
- ARM 包架构通过 OpenWrt `ARCH_PACKAGES` 映射到上游 ARM 或 ARMv7 资产。
- Kconfig 扫描时只由 `easytier-noweb` 声明冲突，避免循环依赖。实际打包时两个包双向互斥，IPK 使用 `Conflicts`，APK 使用 `!包名` 负依赖。运行 `npm run test:packages` 检查两种格式。

## 维护与发布流程

| 版本 | 配置位置 | 何时更新 |
| --- | --- | --- |
| LuCI 插件和仓库 Release | `version.mk` 的 `LUCI_APP_VERSION` | 发布新版软件包时递增。兼容的插件修复可以单独发布补丁版 |
| EasyTier Core | `version.mk` 的 `EASYTIER_DEFAULT_VERSION` | 更换上游程序时连同各架构的 SHA256 一起更新 |
| OpenWrt SDK | `config/build-targets.json` 的 `version` | 同系列更新构建基线时原位替换，无需跟随每个补丁发布插件 |

### 更新软件包内的 EasyTier Core

1. 从 EasyTier 官方 Release 选择新版本，按 `easytier/arch.mk` 的映射核对每种上游资产架构，并计算对应资产的 SHA256。
2. 在 `version.mk` 更新 `EASYTIER_DEFAULT_VERSION` 和该版本所有资产的 `EASYTIER_HASH_*`；不要只更新当前手头设备对应的架构。
3. 运行 `npm run check` 和 `.github/scripts/check-arm-abi.sh`。只验证构建时可保留 LuCI 版本。正式发布包含新 Core 的软件包时再递增 `LUCI_APP_VERSION`。

### EasyTier 2.7.x 兼容性

Core 与 Web 可单独替换。LuCI 根据现有 `status` 返回的两个版本分别显示[受支持的设置](docs/usage.md)，启动脚本只在使用相应新选项时通过程序的 `-V` 复核。切换启动方式或降级时保留 UCI 原值。版本过低或无法识别时，记录日志并跳过不支持的参数，IPv4 DHCP 回退到原有的 `-d`。如果启用了 DERP，命令行模式会拒绝启动，避免无意间失去安全模式。升级或关闭 DERP 后可恢复。

同步的上游 LuCI 提交为 `9c51d3f8d2bfcefd039f2ff2354c6a7674293a06`。新增 UCI 字段沿用上游命名。JavaScript 表单负责配置，`service-core.sh` 和 `service-web.sh` 分别组装启动参数。旧版 Lua 页面和配套下载脚本已移除。

- WireGuard 旧配置保留原值并拒绝启动，提示用户补齐门户私钥、具名客户端并重新导出配置。私钥只通过 `ET_VPN_PORTAL_PRIVATE_KEY` 传递，与 `TZ` 一次设置，避免覆盖环境。
- 官方 Web 账号简写在运行时补全为完整 URL；多线程开关显式传递 `true` 或 `false`，保持升级前的界面语义。
- `--gateway-relay-data` 只传开关本身；上游脚本附带的 `true` 会被官方 2.7.0 程序拒绝。
- 保留本地同步 TOML 校验和 `respawn 3600 5 5`。诊断查询继续按需执行，增加请求串行化、隐藏页面暂停和统计/ACL 翻译；复制保留原始输出。
- 2.7.2 的帮助隐藏了 `--tld-dns-zone`，现有 UCI 配置仍传递该参数。节点输出中的 `cost=ring` 表示本机内部连接。概览统计排除它，诊断页保留它。回归样本 `tests/fixtures/peers-2.7.2-derp.json` 来自仅配置回环 DERP 地址的单节点环境。
- 命令行模式只把启用的 `dns_records`（Core 2.7.1 起）和带备注的 `port_forward`（2.7.2 起）写入 `/var/run/easytier-cli.toml`。临时文件权限为 `0600`，通过 Core 预检后原子替换，由 procd 跟踪，停用或切换模式时清理。Core 仅合并单个 `-c` 文件，启动时用 `--disable-env-parsing` 保留备注原文。普通规则仍通过启动参数传递。
- LuCI 只展示当前域名的 dnsmasq 配置示例，无需增加 DHCP 写权限。Web 2.7.2 起，只有启用 OIDC 时才传递 `web_oidc_extra_audiences`。

可将环境变量指向已校验、与主机架构匹配的官方程序。`npm run test:runtime` 使用 `EASYTIER_TEST_CORE` 和 `EASYTIER_TEST_WEB` 检查启动参数，`npm run test:contracts` 使用 `EASYTIER_TEST_CLI` 检查诊断子命令。以下命令同时启用这三项可选检查。实际组网、VPN 门户、Web 数据库迁移和回退仍需在设备上验证。

```sh
bin=/path/to/easytier-linux-x86_64
EASYTIER_TEST_CORE="$bin/easytier-core" EASYTIER_TEST_WEB="$bin/easytier-web-embed" \
  EASYTIER_TEST_CLI="$bin/easytier-cli" npm run check
```

### PR 构建范围

每个 PR 都运行主机检查和 ARM ABI 校验。`scripts.build.targets pr-scope` 从合并基点比较整个 PR，删除和重命名前的路径也参与判断。

| 改动范围 | SDK 构建 |
| --- | --- |
| 只改中英文 README、开发指南、`docs/` 或 `tests/` | 跳过 |
| 仅在上述范围和 `luci-app-easytier/` 下的 `htdocs/`、`root/`、`po/` 中改动，且涉及 LuCI | 优先架构 x86_64 × 3 个 SDK |
| 其他改动、空差异或无法取得完整差异 | 8 个代表架构 × 3 个 SDK，两组同时调度 |

手动构建和发布独立于 PR 分类。手动验证单个架构时，选择架构并留空 `tag`。完整构建覆盖 22 个架构 × 3 个 SDK。

### 维护 OpenWrt SDK 和架构

`.github/scripts/configure-sdk.sh` 在临时 SDK 中取消内置的内核模块默认选择，交给依赖关系选中 `kmod-tun` 等必要模块。两个 Core 变体和 LuCI 都按模块选中，同一任务内保留共用的构建目录。升级 SDK 后检查日志中的 `Selected kernel modules`、中文翻译和支持 Web 的架构上的内嵌控制台。

稳定版 SDK 按版本和架构缓存镜像层，Snapshot 每次重新安装 SDK。下载缓存 `.sdk-dl` 仅作为源文件镜像，SDK 校验摘要后才使用。缓存未命中时优先尝试 OpenWrt 官方 CDN，再按 SDK 原有顺序下载。签名密钥只在运行容器时传入。

同一 PR 后续推送或重跑时，SDK 自带的 `ccache` 可以复用依赖编译结果。不同 PR 之间不共享这份缓存。每个架构和 SDK 组合的缓存上限为 192 MB，按编译器内容校验。构建日志末尾可查看本次命中统计。手动构建和发布都需要生成索引，不读取或写入这份编译缓存。

`config/build-targets.json`（`schema_version` 为 `2`）中，每个稳定系列 `series` 只保留一个具体 SDK。升级补丁时只改该条目的 `version`，构建矩阵和 ZIP 文件名使用这个完整版本号。Snapshot 只发布 ZIP。

每个系列在 GitHub Pages 上只保留一套软件包和签名索引，避免重复占用空间。`feed_path` 沿用已发布的地址，24.10 使用 `24.10.8`，25.12 使用 `25.12.5`。升级 SDK 时保持地址不变，新系列用系列号作为目录名。

仅更新 SDK 补丁时，先手动运行 `build.yml`，留空 `tag` 做构建验证。核对目标架构、ABI 和依赖，在设备上验证安装与运行，再根据用户实际受影响的情况决定是否发布。`kmod-tun` 由匹配设备固件的官方源提供。

新增系列或架构时，核对中英文[安装指南](docs/installation.md)和发布包指南。新增架构还要检查 `easytier/arch.mk` 的上游资产映射和 `build.yml` 的手动架构选项。`npm run check` 会核对架构选项和清单是否一致。

### 构建产物校验与发布

正式发布时，从默认分支手动运行 `build.yml`，选择全部架构（`all`），填写与 `LUCI_APP_VERSION` 一致的未使用标签（可带 `v` 前缀）。留空 `tag` 时不会创建 Release 或部署软件源。

构建时按目标架构核对 IPK 文件名。CI 设置 `CHECK_APK_ARCH=1`，用 SDK 的 `apk adbdump` 读取 APK 包内元数据，覆盖 PR 和 Snapshot。两个 Core 包必须匹配目标架构，LuCI 包可以使用架构无关标记。签名索引校验还会用 `PACKAGE_ARCH` 核对索引记录。

Release 归档和软件源组装分别在目标目录旁暂存，全部验证通过后再重命名。失败后可以原路径重试，已有输出不会被覆盖。

### 软件源签名密钥

GitHub Secrets `OPKG_FEED_SIGNING_KEY` 与 `.github/pages/keys/easytier-opkg.pub` 配对；`APK_FEED_SIGNING_KEY` 与 `.github/pages/keys/easytier-apk.pem` 配对。发布和签名索引验证都要求两种私钥 Secret 可用。设备安装的公钥是本地信任配置，仓库替换公钥不会自动更新设备上的信任密钥；密钥轮换需要另行安排设备迁移。

只有默认分支上的发布或显式勾选 `verify_signed_indexes` 的任务会向稳定版 SDK 提供对应格式的签名密钥。普通构建、PR 和 Snapshot 均不接收仓库签名密钥。主机测试使用模拟索引和包文件，实际验签仍由 SDK 容器执行。发布前会再次检查 tag，核对完整目标集合、每个 ZIP 的内容和 SHA256SUMS。

### 首次启动的防火墙配置迁移

服务加载防火墙配置时，如果迁移标记 `firewall_input_migration_version` 不是 `1`，且 `allow_router_input` 尚未设置，插件会将旧选项 `auto_config_firewall` 的值 `1` 映射为 `1`，其他值映射为 `0`；旧选项缺失时按 `1` 处理。已有 `allow_router_input` 值会保留。迁移完成后写入标记并提交 `easytier` UCI，此后启动不会再次覆盖用户选择。相关行为由 `tests/runtime/firewall.test.sh` 覆盖。

## 本地构建

在 OpenWrt 24.10 或更新版本 SDK 中将本仓库配置为 feed：

```sh
echo "src-link easytier /path/to/luci-app-easytier" >> feeds.conf
./scripts/feeds update easytier
./scripts/feeds install -a -p easytier
make menuconfig
make package/feeds/easytier/easytier/compile V=s
make package/feeds/easytier/easytier-noweb/compile V=s
make package/feeds/easytier/luci-app-easytier/compile V=s
```

`easytier` 包可选安装内嵌 Web 控制台；`easytier-noweb` 不包含它。仓库的 GitHub Actions 构建 OpenWrt 24.10、25.12 和 Snapshot 包。

## 提交前检查

- `npm run check` 统一运行 ESLint、ShellCheck、Shell 语法检查、JSON 校验、gettext 格式与翻译键检查，以及主机侧回归检查。
- `tests/runtime/firewall.test.sh` 覆盖默认拒绝、本机访问开关、四种转发方向、总开关清理、幂等更新和旧配置迁移。
- `tests/packages/arch-mapping.test.sh` 核对 ARM soft-float/hard-float 与其他受支持架构的上游资产映射。
- `.github/scripts/check-arm-abi.sh` 会联网下载 EasyTier 上游 ARM 资产，验证固定 SHA256 和 ELF ABI；CI 单独运行。
- 对照 [PR 构建范围](#pr-构建范围)核对选中的 SDK 目标。
- 在 OpenWrt SDK 中分别构建 LuCI 包与核心包，确认目标架构和包格式。
- 在设备上核对服务启动/停止、UCI 保存、自动接口/防火墙开关、TOML 启动、上传校验和 Web 数据库重置。
- 在线更新需实测首次安装、直连和两种代理下载、拒绝自定义代理重定向、校验失败与安装回滚。核对 Web 和运行中的 Core 进程保持不变，重启后再验证新版本和节点连接。
