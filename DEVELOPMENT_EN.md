# Development Guide

[Project home](README_EN.md) · [简体中文](DEVELOPMENT.md)

## Target and structure

The target is OpenWrt 24.10, 25.12, and later. The pages use native LuCI JavaScript modules. OpenWrt manages the service through `/etc/rc.common` and procd. The paths below are relative to `luci-app-easytier/`.

```text
htdocs/luci-static/resources/view/easytier/   Overview, Core settings, diagnostics, TOML, and Web pages
htdocs/luci-static/resources/easytier/
  common.js                                   RPC calls, service state checks, and action feedback
  settings.js                                 Core and Web form groups, keyboard navigation, and validation messages
  program.js                                  Binary paths and uploads on the Overview page
  peers.js                                    Peer parsing and summaries shared by Overview and Diagnostics
  diagnostic.js                               Diagnostic queries, requests, and response parsing
  diagnostic_table.js                         Diagnostic tables, filters, sorting, and details
  easytier.css                                Shared styles
root/usr/share/luci/menu.d/                   LuCI menu
root/usr/share/rpcd/acl.d/                    Least-privilege rules
root/usr/libexec/easytier/                    rpc queries, manage operations, and watchdog connectivity checks
root/etc/init.d/easytier                      procd entry point loading the firewall and service modules
root/usr/share/easytier/
  service.sh                                  UCI loading, shared argument handling, network and service coordination
  service-core.sh                             Core validation and startup in CLI, TOML, and Web modes
  service-web.sh                              Validation, arguments, and startup for the self-hosted Web Console
  firewall.sh                                 UCI network and firewall rules
  manage-upload.sh                            Upload validation, staging, replacement, and rollback
```

## Cross-file change map

Use this table to identify related modules and regression checks. Paths to `tests/`, `scripts/`, and build files are relative to the repository root.

| Change | Files to review together | Related checks |
| --- | --- | --- |
| Core or Web settings | `config.js` or `web.js`, `settings.js`, defaults in `root/etc/config/easytier`, `service.sh`, and the corresponding `service-core.sh` or `service-web.sh`. Include `firewall.sh` for network rules. | `npm run test:luci`, `npm run test:runtime` |
| TOML and machine ID | `toml.js`, `service-core.sh`, and file path and method ACLs | `tests/luci/toml.test.mjs`, `tests/runtime/service-core.test.sh` |
| Overview and binary installation | `status.js`, `program.js`, `manage`, `manage-upload.sh` | `tests/luci/program.test.mjs`, `tests/runtime/manage-upload.test.sh` |
| Peers and diagnostics | `diagnostics.js`, `diagnostic.js`, `diagnostic_table.js`, `peers.js`, and the peer summary on the Overview page | `tests/luci/diagnostics.test.mjs`, `tests/luci/status.test.mjs` |
| RPC query or management operation | The calling page, `common.js`, the action allowlist in `rpc` or `manage`, and the exact permissions in `root/usr/share/rpcd/acl.d/luci-app-easytier.json` | `npm run test:contracts` |
| Package version, checksum, or build target | `version.mk`, `config/build-targets.json`, shared check scripts, and `.github/workflows/`. Avoid duplicating target lists in workflow code. | `python3 -m scripts.build.targets check`, `tests/packages/package-hashes.test.sh`, `tests/packages/arch-mapping.test.sh` |
| Installation and rollback instructions | Both READMEs, matching guides in `docs/` and `docs/en/`, `.github/pages/index.html` and `.github/README_PACKAGE.md.in` | `python3 -m unittest tests.tooling.test_package_artifacts` |

Page tests use `tests/lib/luci/loader.mjs` to load views and local dependencies. Service and firewall tests share the UCI mock in `tests/lib/shell/uci.sh`.

## Host checks and test groups

Use a Linux host with Node.js 24, npm, Python 3.10+, Bash 5, GNU Make, ShellCheck, ripgrep, GNU gettext, tar, gzip and unzip. Run these commands from the repository root.

```sh
npm ci
npm run check
```

Run `npm run lint` for static checks or `npm test` for the five host test groups below. `npm run check` runs both. PR checks use Python 3.10, the minimum supported version.

Place new tests under their group and use `*.test.mjs`, `*.test.sh` or `test_*.py` for recursive discovery. Register new groups in the `groups` array in `scripts/check.sh`. Full checks reject tests outside registered groups, empty groups and non-executable service or CI entry points. Keep shared mocks in `tests/lib/` and sample data in `tests/fixtures/`.

| Command | Directory | Coverage |
| --- | --- | --- |
| `npm run test:luci` | `tests/luci/` | Views, forms, peers, uploads and interactions |
| `npm run test:runtime` | `tests/runtime/` | Core, Web, service lifecycle, network commits, watchdog and installation rollback |
| `npm run test:contracts` | `tests/contracts/` | LuCI requests, CLI arguments, management actions and exact ACLs |
| `npm run test:packages` | `tests/packages/` | Architecture mapping and checksums with Make fixtures in `make/` |
| `npm run test:tooling` | `tests/tooling/` | Check runner, translations, build matrices, feeds and release tools |

`scripts/checks/` handles static and translation checks. `scripts/build/` handles the target manifest and package selection. `scripts/release/` handles release validation, indexes, archives and feed assembly. Workflows share host checks and SDK build steps in `.github/actions/`. Run `npm run check:abi` separately with curl, sha256sum and readelf to download and check upstream ARM assets.

### Optional browser regression tests and screenshots

Use a LuCI checkout containing luci-base and the Bootstrap theme, Playwright and Chromium. The runner defaults to `../openwrt/feeds/luci`, a locally installed `playwright` module and its Chromium browser. Set `PLAYWRIGHT` to an absolute module path or `CHROME` to a browser executable to override these defaults. The host checks run independently.

```sh
LUCI_ROOT=/path/to/luci BROWSER_OUTPUT=/tmp/easytier-pages npm run test:browser
```

The browser loads all five views at the intercepted `luci.test` origin with in-memory UCI, file and RPC fixtures. It checks Chinese and English layouts on desktop and mobile, form saves, validation and focus. Set `BROWSER_OUTPUT` to write screenshots. Review the files in `zh-CN/1024/` before updating `docs/image/`.

## LuCI pages and permissions

- Use LuCI's native modules for UCI, file access, and fixed helper operations. Do not add a frontend framework or build step.
- ACLs should expose only the plugin's UCI settings, required files, fixed helper operations, specific service actions, and the fixed upload destination.
- Helpers must validate their own arguments. Do not interpolate page input into shell commands or add arbitrary execution through `eval`, `sh -c`, or wildcard command access.
- When adding file access, check both the path ACL and the required `ubus.file` methods. File deletion needs the `remove` permission.

## Maintaining translations

Mark JavaScript string literals with `_()` or `N_()` where they are defined. The checker also extracts `title` and `description` from menu and ACL JSON files, plus literal `error` and `success` replies in `manage` and `manage-upload.sh`. The `common.js` module translates these replies.

Update `po/templates/easytier.pot` and `po/zh_Hans/easytier.po` together when wording changes. The first command flags missing and unused keys in either catalog. Chinese translations must be nonempty, free of `fuzzy` flags, and preserve placeholder count, format, and order. The second command runs the checker's unit tests.

```sh
python3 -m scripts.checks.translations
python3 -m unittest tests/tooling/test_translations.py
```

## Service management

- Start foreground processes directly through procd. Do not manage them with shell backgrounding, `nohup`, or process-name matching.
- `service.sh` loads the configuration, checks Core and the self-hosted Web Console in order, starts the enabled components, then commits network and firewall changes. The `tests/runtime/service.test.sh` harness loads these modules in the order and from the paths listed in the init script.
- Pass UCI options as separate arguments and append list values one at a time. Core listener arguments and WAN rules share the `cli_listeners_enabled` check. Review both when adding a listener protocol.
- The interface toggle and firewall toggle manage separate UCI entries. If a port becomes empty or invalid, remove its old rule instead of leaving the previous port open.
- The service does not fetch or self-update binaries online. OpenWrt package management updates packaged binaries; manual upload is for custom builds and paths.

The watchdog checks four decimal IPv4 octets and skips leading zeros, masks and out-of-range addresses. It requests a restart only when there is at least one valid target and all valid targets are unreachable. LuCI validates saved entries and pending input when monitoring is enabled and retains the list when disabled. Both test suites use `tests/fixtures/watchdog-targets.txt`. Tests intercept network and service calls.

## Core packages

`easytier/Makefile` and `easytier-noweb/Makefile` share `easytier/common.mk`. Packages use OpenWrt's download and checksum flow with the upstream asset name `easytier-linux-<arch>-v<version>.zip`.

- `EASYTIER_VERSION` pins the upstream core binary; `LUCI_APP_VERSION` versions the LuCI package and repository release tag.
- The default upstream core version, LuCI version, and per-architecture SHA256 hashes are centralized in `version.mk`.
- A custom core version must set both `EASYTIER_VERSION` and `EASYTIER_HASH`; the build should fail when the checksum is missing.
- Keep source verification enabled in release builds. Do not download binaries on the device or skip checksum verification.
- Map ARM packages to the upstream ARM or ARMv7 asset using OpenWrt's `ARCH_PACKAGES` value.

## Maintenance and release workflows

### Updating EasyTier Core

1. Choose a new EasyTier upstream release, check each asset architecture against `easytier/arch.mk`, and calculate the SHA256 for every mapped asset.
2. Update `EASYTIER_DEFAULT_VERSION` and all `EASYTIER_HASH_*` values for that release in `version.mk`. Do not update only the architecture available on your own device.
3. `EASYTIER_VERSION` and `LUCI_APP_VERSION` serve different purposes. A build-only check can change only the Core version. To publish packages containing the new Core, also increment `LUCI_APP_VERSION`, which versions the LuCI package and repository Release tag.
4. Run `npm run check`, the architecture mapping checks, and `.github/scripts/check-arm-abi.sh`. For a release, manually run `build.yml` from the repository default branch, enter a tag matching `LUCI_APP_VERSION` (optional `v` prefix), and select `all`. PR smoke covers 8 representative architectures × 3 SDKs; a full release builds 22 architectures × 3 SDKs.

### Synchronizing EasyTier 2.7.0

The synchronized upstream LuCI commit is `9c51d3f8d2bfcefd039f2ff2354c6a7674293a06`. New UCI fields keep their upstream names. JavaScript forms handle configuration, and `service-core.sh` and `service-web.sh` build the respective startup arguments. The legacy Lua pages and runtime download scripts have been removed.

- Keep legacy WireGuard values and refuse startup with instructions to supply a portal key, named clients, and freshly exported client configurations. Pass the key only through `ET_VPN_PORTAL_PRIVATE_KEY`, setting it together with `TZ` to preserve both environment values.
- Expand official Web username shortcuts into full URLs at runtime. Pass the multithreading choice explicitly as `true` or `false` to preserve the previous UI semantics.
- Pass `--gateway-relay-data` without a value. The trailing `true` in the upstream script is rejected by the official 2.7.0 binary.
- Keep synchronous TOML validation and `respawn 3600 5 5`. Diagnostics remain on demand, with serialized queries, hidden-page refresh suspension, and statistics/ACL translations. Copying preserves raw output.
- Set `EASYTIER_TEST_CORE` and `EASYTIER_TEST_WEB` to official host binaries to check generated arguments during `npm run test:runtime`. The regular checks do not require these binaries. VPN Portal operation, Web database migration, and rollback still need device validation.

### Adding an SDK or architecture

Review `config/build-targets.json`, `easytier/arch.mk`, the manual architecture choices in `build.yml`, and SDK versions in both translations of the [installation guide](docs/en/installation.md) and the generated package guide. `npm run check` verifies that the target manifest and manual architecture choices agree. For a new architecture, also verify its upstream asset mapping and ABI.

For stable SDKs, `version` pins the build baseline, `feed_path` independently selects the feed directory, and `feed_aliases` lists old directories to retain. The 25.12.5 SDK currently uses `feed_path: "25.12"` and `feed_aliases: ["25.12.5"]`; 24.10.8 keeps `feed_path: "24.10.8"` with no aliases. Build selection and Release archive names continue to use the exact SDK version. Snapshot publishes only Release archives, without a stable feed.

When upgrading an SDK, retain the series directory and every published compatibility alias. Aliases mirror the series' current signed indexes and packages; they do not pin an old SDK permanently. Publish real files for compatibility directories on GitHub Pages rather than relying on symlinks. A series feed still requires compatibility validation across point releases: check userspace package architecture, ABI, and dependencies, then validate installation and operation on devices. Obtain `kmod-tun` from the official feed matching the device firmware.

### Build artifacts and publication

Builds check IPK filenames against the target architecture. CI sets `CHECK_APK_ARCH=1` to inspect APK metadata with the SDK's `apk adbdump`, including PR and Snapshot builds. Both Core packages must match the target. LuCI packages may be architecture independent. Signed index verification also checks the records against `PACKAGE_ARCH`.

Release archiving and feed assembly each stage files beside their destination and rename the directory after validation. Failed builds can retry at the same path. Existing outputs are preserved.

### Package feed signing keys

The `OPKG_FEED_SIGNING_KEY` GitHub secret pairs with `.github/pages/keys/easytier-opkg.pub`; `APK_FEED_SIGNING_KEY` pairs with `.github/pages/keys/easytier-apk.pem`. Both private-key secrets are required for releases and signed-index verification. Devices store their trusted public keys locally, so changing a repository public key does not update device trust automatically. Key rotation requires a separate device migration plan.

Only releases and explicit `verify_signed_indexes` runs on the default branch pass the corresponding signing key to each stable SDK. Ordinary builds, PRs and Snapshot builds receive no repository signing keys. Host tests use synthetic packages and indexes. The SDK container still verifies signatures. Publication rechecks the tag, the full set of targets, each ZIP and SHA256SUMS.

### First-start firewall configuration migration

When the service loads firewall configuration, if `firewall_input_migration_version` is not `1` and `allow_router_input` is unset, the plugin maps a legacy `auto_config_firewall` value of `1` to `1` and any other value to `0`; a missing legacy option defaults to `1`. An existing `allow_router_input` value is preserved. The migration then writes the marker and commits the `easytier` UCI package, so later starts do not overwrite the user's choice. `tests/runtime/firewall.test.sh` covers this behavior.

The manual upload helper accepts only the supported EasyTier filenames. It validates archive paths before extracting to a temporary directory. Each target ELF must have a valid file header and return EasyTier version information within a timeout. All files are staged and checked before replacement; a failed replacement restores the previous files.

## Local build

Add this repository as a feed in an OpenWrt 24.10 or newer SDK:

```sh
echo "src-link easytier /path/to/luci-app-easytier" >> feeds.conf
./scripts/feeds update easytier
./scripts/feeds install -a -p easytier
make menuconfig
make package/feeds/easytier/easytier/compile V=s
make package/feeds/easytier/easytier-noweb/compile V=s
make package/feeds/easytier/luci-app-easytier/compile V=s
```

The `easytier` package can include the embedded Web Console; `easytier-noweb` omits it. GitHub Actions builds packages for OpenWrt 24.10, 25.12, and Snapshot.

## Before submitting

- `npm run check` runs ESLint, ShellCheck, shell syntax checks, JSON validation, gettext format and translation-key checks, and host-side regression checks.
- `tests/runtime/firewall.test.sh` covers the default deny policy, router input, all forwarding directions, cleanup, idempotence, and legacy migration.
- `tests/packages/arch-mapping.test.sh` checks ARM soft-float/hard-float and other supported asset mappings.
- `.github/scripts/check-arm-abi.sh` downloads EasyTier ARM assets and checks their pinned SHA256 hashes and ELF ABI; CI runs it separately.
- PR smoke runs static checks and 8 representative targets × 3 SDKs; the manual full build covers 22 targets × 3 SDKs.
- Build the LuCI and core packages in an OpenWrt SDK; confirm target architecture and package format.
- On a device, check service start/stop, UCI saves, independent interface/firewall toggles, TOML startup, upload validation, and Web database reset.
