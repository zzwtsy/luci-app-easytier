# Development Guide

[Project home](README_EN.md) · [简体中文](DEVELOPMENT.md)

## Target and structure

The target is OpenWrt 24.10, 25.12, and later. The pages use native LuCI JavaScript modules. OpenWrt manages the service through `/etc/rc.common` and procd. The paths below are relative to `luci-app-easytier/`.

```text
htdocs/luci-static/resources/view/easytier/   Overview, Core settings, diagnostics, TOML, and Web pages
htdocs/luci-static/resources/easytier/
  common.js                                   RPC calls, service state checks, and action feedback
  settings.js                                 Shared form groups, keyboard navigation, version comparison, and address validation
  cli_validation.js                           DHCP, DERP, DNS record, forwarding comment, and argument validation
  program.js                                  Binary paths and uploads on the Overview page
  update.js                                   Core and CLI version checks, confirmation, and progress
  peers.js                                    Peer parsing and summaries shared by Overview and Diagnostics
  diagnostic.js                               Diagnostic queries, requests, and response parsing
  diagnostic_table.js                         Diagnostic tables, filters, sorting, and details
  easytier.css                                Shared styles
root/usr/share/luci/menu.d/                   LuCI menu
root/usr/share/rpcd/acl.d/                    Least-privilege rules
root/usr/libexec/easytier/                    rpc queries, manage operations, update jobs, and watchdog checks
root/etc/init.d/easytier                      procd entry point loading the firewall and service modules
root/usr/share/easytier/
  service.sh                                  UCI loading, shared argument handling, network and service coordination
  service-core.sh                             Core validation and startup in CLI, TOML, and Web modes
  service-cli.sh                              Version checks, validation, and DHCP, DERP, and transport arguments
  service-overlay.sh                          Static DNS records and forwarding comments for command-line mode
  service-web.sh                              Validation, arguments, and startup for the self-hosted Web Console
  firewall.sh                                 UCI network and firewall rules
  manage-upload.sh                            Upload validation, staging, replacement, and rollback
  update-release.sh                           Official release metadata, architecture matching, and download verification
  update-install.sh                           Path checks, version comparison, and Core/CLI installation
```

## Cross-file change map

Use this table to identify related modules and regression checks. Paths to `tests/`, `scripts/`, and build files are relative to the repository root.

| Change | Files to review together | Related checks |
| --- | --- | --- |
| Core or Web settings | `config.js` or `web.js`, `settings.js`, defaults in `root/etc/config/easytier`, `service.sh`, and the corresponding `service-core.sh` or `service-web.sh`. Include `cli_validation.js` and `service-cli.sh` for CLI options and `firewall.sh` for network rules. | `npm run test:luci`, `npm run test:runtime` |
| Static DNS and forwarding comments in command-line mode | `config.js`, `cli_validation.js`, `service-overlay.sh`, `service-cli.sh`, `service-core.sh` | `tests/luci/config.test.mjs`, `tests/runtime/service-core.test.sh`, `npm run test:browser` |
| TOML and machine ID | `toml.js`, `service-core.sh`, and file path and method ACLs | `tests/luci/toml.test.mjs`, `tests/runtime/service-core.test.sh` |
| Overview and binary installation | `status.js`, `program.js`, `manage`, `manage-upload.sh` | `tests/luci/program.test.mjs`, `tests/runtime/manage-upload.test.sh` |
| Online Core and CLI updates | `program.js`, `update.js`, `manage`, `rpc`, `update`, `update-release.sh`, `update-install.sh`, `manage-upload.sh` and ACLs | `npm run test:luci`, `npm run test:contracts`, `npm run test:runtime` |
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
| `npm run test:packages` | `tests/packages/` | Architecture mapping, checksums and package conflicts with Make fixtures in `make/` |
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

Mark JavaScript string literals with `_()` or `N_()` where they are defined. The checker also extracts `title` and `description` from menu and ACL JSON files, plus literal `error` and `success` replies in `manage`, `update`, and `manage-upload.sh`. The `common.js` module translates these replies. The `update.js` module maps update progress and error codes to translated messages.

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
- Service startup uses only local binaries. Users initiate online checks and installations in LuCI. The updater neither schedules downloads nor restarts services.

The watchdog checks four decimal IPv4 octets and skips leading zeros, masks and out-of-range addresses. It requests a restart only when there is at least one valid target and all valid targets are unreachable. LuCI validates saved entries and pending input when monitoring is enabled and retains the list when disabled. Both test suites use `tests/fixtures/watchdog-targets.txt`. Tests intercept network and service calls.

## Installing binaries on the router

[Online updates](docs/en/usage.md#update-core-and-cli-online) run as one-shot procd jobs so LuCI requests can finish before downloads complete. The `manage` helper handles `check-update` and `install-update`. The `rpc` helper reports progress through `update-status`. Grant access only to these specific operations. The router determines the official ZIP URL and expected checksum.

`update-release.sh` selects a ZIP using `DISTRIB_ARCH` from `/etc/openwrt_release`. Keep the architecture mapping in sync with `easytier/arch.mk`. The router always fetches the stable release tag, file size, and SHA256 directly from the official GitHub API. After verification, the updater installs Core and CLI at the active paths, leaving Web, LuCI, and package manager records unchanged. See the [installation guide](docs/en/installation.md#check-firmware-and-architecture) for runtime dependencies.

ZIP downloads use GitHub directly by default. Users can select `https://gh-proxy.org/` or [a custom download proxy](docs/en/usage.md#use-a-custom-download-proxy). Keep the custom HTTPS prefix local to the current page and out of UCI. Validate the prefix independently on the router, add a trailing `/` if needed, and append the full official ZIP URL. Resolve the custom proxy domain with `resolveip`, pin the download to a verified public IP address, and reject redirects.

Online updates and manual uploads share an installation lock. The manual upload helper accepts only supported EasyTier filenames and validates archive paths before extraction. Stage every binary, check its ELF header, and verify its version output within a timeout before replacing any files. A failed replacement restores the previous files. After a successful installation, the user decides when to restart.

## Core packages

`easytier/Makefile` and `easytier-noweb/Makefile` share `easytier/common.mk`. Packages use OpenWrt's download and checksum flow with the upstream asset name `easytier-linux-<arch>-v<version>.zip`.

- `EASYTIER_VERSION` defaults to `EASYTIER_DEFAULT_VERSION` in `version.mk`.
- A custom core version must set both `EASYTIER_VERSION` and `EASYTIER_HASH`; the build should fail when the checksum is missing.
- Release builds verify the upstream archive against a pinned SHA256 and bundle the binaries in the package. Online updates on the router leave the build version unchanged.
- Map ARM packages to the upstream ARM or ARMv7 asset using OpenWrt's `ARCH_PACKAGES` value.
- Only `easytier-noweb` declares a conflict during Kconfig scanning to avoid a dependency cycle. Both packages declare the conflict at build time using `Conflicts` for IPK and a negative dependency (`!package`) for APK. Run `npm run test:packages` to check both formats.

## Maintenance and release workflows

| Version | Setting | When to update |
| --- | --- | --- |
| LuCI app and repository release | `LUCI_APP_VERSION` in `version.mk` | Increment for a new package release. A backward-compatible app fix can ship as a patch release. |
| EasyTier Core | `EASYTIER_DEFAULT_VERSION` in `version.mk` | Update with the SHA256 hashes for every architecture when changing the upstream binaries. |
| OpenWrt SDK | `version` in `config/build-targets.json` | Replace the pinned SDK in place within a series. An SDK patch alone does not require an app release. |

### Updating the packaged EasyTier Core

1. Choose a new EasyTier upstream release, check each asset architecture against `easytier/arch.mk`, and calculate the SHA256 for every mapped asset.
2. Update `EASYTIER_DEFAULT_VERSION` and all `EASYTIER_HASH_*` values for that release in `version.mk`. Do not update only the architecture available on your own device.
3. Run `npm run check` and `.github/scripts/check-arm-abi.sh`. Keep the LuCI version for build-only checks. Increment `LUCI_APP_VERSION` when publishing packages with the new Core.

### EasyTier 2.7.x compatibility

Core and Web can be replaced independently. LuCI uses both versions from the existing `status` response to show [supported settings](docs/en/usage.md). Startup scripts check each binary with `-V` only when a versioned option is in use. Switching modes or downgrading preserves UCI values. Older or unrecognized versions log and skip unsupported options. IPv4 DHCP falls back to plain `-d`. With DERP enabled, CLI startup stops to avoid silently losing secure mode. Upgrade Core or disable DERP to resume.

The synchronized upstream LuCI commit is `9c51d3f8d2bfcefd039f2ff2354c6a7674293a06`. New UCI fields keep their upstream names. JavaScript forms handle configuration, and `service-core.sh` and `service-web.sh` build the respective startup arguments. The legacy Lua pages and their download scripts have been removed.

- Keep legacy WireGuard values and refuse startup with instructions to supply a portal key, named clients, and freshly exported client configurations. Pass the key only through `ET_VPN_PORTAL_PRIVATE_KEY`, setting it together with `TZ` to preserve both environment values.
- Expand official Web username shortcuts into full URLs at runtime. Pass the multithreading choice explicitly as `true` or `false` to preserve the previous UI semantics.
- Pass `--gateway-relay-data` without a value. The trailing `true` in the upstream script is rejected by the official 2.7.0 binary.
- Keep synchronous TOML validation and `respawn 3600 5 5`. Diagnostics remain on demand, with serialized queries, hidden-page refresh suspension, and statistics/ACL translations. Copying preserves raw output.
- Core 2.7.2 hides `--tld-dns-zone` from help but still accepts it for existing UCI configurations. In the peer list, `cost=ring` marks an internal link. Exclude it from the remote count and keep it in diagnostics. The sample in `tests/fixtures/peers-2.7.2-derp.json` came from a single node configured with a loopback DERP address.
- In command-line mode, `/var/run/easytier-cli.toml` contains only enabled `dns_records` (Core 2.7.1+) and annotated `port_forward` rules (2.7.2+). The service creates a private file with mode `0600`, validates it with Core and replaces it atomically. procd tracks the file until the service stops or changes mode. Core merges a single `-c` file with CLI arguments. Pass `--disable-env-parsing` to preserve literal comments. Plain rules stay on the command line.
- LuCI previews dnsmasq settings for the current zone without requiring DHCP write access. Web 2.7.2+ receives `web_oidc_extra_audiences` only when OIDC is enabled.

Optionally point the following variables at verified official binaries for the host architecture. `npm run test:runtime` checks startup arguments using `EASYTIER_TEST_CORE` and `EASYTIER_TEST_WEB`. `npm run test:contracts` checks diagnostic subcommands using `EASYTIER_TEST_CLI`. Run both sets of checks together with the command below. Verify networking, VPN Portal operation, Web database migration and rollback on a device.

```sh
bin=/path/to/easytier-linux-x86_64
EASYTIER_TEST_CORE="$bin/easytier-core" EASYTIER_TEST_WEB="$bin/easytier-web-embed" \
  EASYTIER_TEST_CLI="$bin/easytier-cli" npm run check
```

### PR build coverage

Every PR runs host checks and ARM ABI verification. `scripts.build.targets pr-scope` compares the entire PR against its merge base, including deleted paths and both sides of renames.

| Changed files | SDK builds |
| --- | --- |
| Only the English and Chinese READMEs, development guides, `docs/` or `tests/` | Skip SDK builds |
| Changes in the `htdocs/`, `root/` or `po/` subdirectories of `luci-app-easytier/`, optionally with the files listed above | Priority architecture x86_64 × 3 SDKs |
| Other changes, an empty diff or an incomplete comparison | 8 representative architectures × 3 SDKs, with both groups eligible to run together |

Manual builds and releases use a separate matrix. For a single-architecture check, select the architecture and leave `tag` blank. A full build covers 22 architectures × 3 SDKs.

### Maintaining OpenWrt SDKs and architectures

`.github/scripts/configure-sdk.sh` clears the kernel module defaults in the temporary SDK so dependencies select the required modules, including `kmod-tun`. Both Core variants and LuCI build as modules and share build directories within a job. After an SDK upgrade, check the `Selected kernel modules` log entry, the Chinese translation and the embedded console on supported architectures.

Stable SDK image layers are cached per version and architecture. Snapshot installs a fresh SDK on every run. The SDK uses `.sdk-dl` as a source mirror and verifies the file hashes. On a cache miss it tries the official OpenWrt CDN before its usual download sources. Signing keys are passed only at container runtime.

Later pushes and reruns of the same PR can reuse compiled dependencies through the SDK's bundled `ccache`. Separate PRs do not share this cache. Each architecture and SDK pair has a 192 MB cache limit. The compiler is checked by content. See the end of the build log for the current run's cache hits. Manual builds and releases generate indexes and neither read nor write this compiler cache.

In `config/build-targets.json` (`schema_version` set to `2`), pin one SDK per stable `series`. For a patch update, change only the existing entry's `version`. The build matrix and ZIP names use the exact SDK version. Snapshot ships only as ZIPs.

To conserve GitHub Pages storage, publish one set of packages and signed indexes per series. Keep the published `feed_path` unchanged across SDK updates. The 24.10 series uses `24.10.8` and 25.12 uses `25.12.5`. Use the series number as the directory name for new series.

For an SDK patch alone, first run `build.yml` manually with an empty `tag`. Check the target architecture, ABI and dependencies, then test installation and operation on a device. Decide whether to publish based on the impact on users. Obtain `kmod-tun` from the official feed matching the device firmware.

When adding a series or architecture, review both translations of the [installation guide](docs/en/installation.md) and the generated package guide. For a new architecture, also check the upstream asset mapping in `easytier/arch.mk` and the manual architecture choices in `build.yml`. `npm run check` verifies that these choices match the manifest.

### Build artifacts and publication

To publish, run `build.yml` manually from the default branch, select `all` architectures and enter an unused tag matching `LUCI_APP_VERSION` with an optional `v` prefix. Leaving `tag` empty skips both release publication and feed deployment.

Builds check IPK filenames against the target architecture. CI sets `CHECK_APK_ARCH=1` to inspect APK metadata with the SDK's `apk adbdump`, including PR and Snapshot builds. Both Core packages must match the target. LuCI packages may be architecture independent. Signed index verification also checks the records against `PACKAGE_ARCH`.

Release archiving and feed assembly each stage files beside their destination and rename the directory after validation. Failed builds can retry at the same path. Existing outputs are preserved.

### Package feed signing keys

The `OPKG_FEED_SIGNING_KEY` GitHub secret pairs with `.github/pages/keys/easytier-opkg.pub`; `APK_FEED_SIGNING_KEY` pairs with `.github/pages/keys/easytier-apk.pem`. Both private-key secrets are required for releases and signed-index verification. Devices store their trusted public keys locally, so changing a repository public key does not update device trust automatically. Key rotation requires a separate device migration plan.

Only releases and explicit `verify_signed_indexes` runs on the default branch pass the corresponding signing key to each stable SDK. Ordinary builds, PRs and Snapshot builds receive no repository signing keys. Host tests use synthetic packages and indexes. The SDK container still verifies signatures. Publication rechecks the tag, the full set of targets, each ZIP and SHA256SUMS.

### First-start firewall configuration migration

When the service loads firewall configuration, if `firewall_input_migration_version` is not `1` and `allow_router_input` is unset, the plugin maps a legacy `auto_config_firewall` value of `1` to `1` and any other value to `0`; a missing legacy option defaults to `1`. An existing `allow_router_input` value is preserved. The migration then writes the marker and commits the `easytier` UCI package, so later starts do not overwrite the user's choice. `tests/runtime/firewall.test.sh` covers this behavior.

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
- Check the selected SDK targets against [PR build coverage](#pr-build-coverage).
- Build the LuCI and core packages in an OpenWrt SDK; confirm target architecture and package format.
- On a device, check service start/stop, UCI saves, independent interface/firewall toggles, TOML startup, upload validation, and Web database reset.
- Test first installation, direct downloads, both proxy options, checksum failures, and replacement rollback on a router. Verify that the updater rejects redirects from a custom proxy. Confirm that Web and the running Core process stay untouched, then restart and check the new version and peer connections.
