# User guide

[Project home](../../README_EN.md) · [简体中文](../usage.md)

Open **VPN → EasyTier → Overview** in LuCI. If Core shows **Not installed**, follow the [installation guide](installation.md) or [install Core and CLI online](#update-core-and-cli-online) under **Program Management**.

## Start Core and verify the connection

1. Under **Settings → General Settings**, select **Enable EasyTier Core** and set **Startup Method** to **CLI Arguments**.
2. Match your other nodes' **Network Name** and **Network Secret**. Add initial addresses under **Peer Nodes**. If you cannot reach an initial peer directly, you can [connect through DERP](#connect-through-derp). Select **Enable DHCP** or enter an unused virtual IPv4 address.
3. Review pending LuCI changes and select **Save & Apply**. **Save** alone stages changes. The plugin stores its UCI settings in `/etc/config/easytier`.
4. Return to **Overview**. If Core shows **Stopped**, select **Start**. If Web is already running, the page offers **Restart**, which briefly interrupts Web.
5. Once Core shows **Running**, expand **TUN Interface** for addresses, MTU and byte counters. Select **Load Peers** to check connections.

**Start, Stop, and Restart affect both Core and Web.** OpenWrt's procd starts only enabled components. Stopping the service leaves them enabled.

## Switch startup methods

Change the method under **Settings → General Settings** and apply it. Switching preserves secrets, peers, and Web configuration addresses. To remove a value, return to its mode, clear the field, and save.

| Startup method | What to do |
| --- | --- |
| CLI Arguments | Set listeners and NAT traversal under **Connectivity**, subnets and forwarding under **Routing and Proxy**, and the WireGuard VPN portal under **Security**. |
| Configuration File | Edit `/etc/easytier/config.toml` under **Configuration File** and select **Save Configuration File**. Only an enabled Core in this mode reads the file at startup. Invalid TOML prevents startup. |
| Web Console | Enter a **Web Configuration Address** such as `udp://config-server.easytier.cn:22020/username`. The plugin expands legacy official usernames at startup. Connecting to a configuration server does not require hosting Web locally. |

The **Configuration File** page saves to disk without restarting EasyTier. Use **Restore Saved Value** to discard unsaved edits.

Apply or discard pending startup changes before saving the TOML file. **Restart EasyTier (Core and Web)** appears after a successful save if the startup checks pass. If it is missing, follow the page's instructions, then start or restart the service from **Overview**.

This page also saves the **Machine ID** separately. Clear it and save to generate a new ID next time Core starts in Web Console mode.

## Configure virtual addresses and transport options

These **CLI Arguments** options are off or empty by default. LuCI checks the installed Core and Web versions separately. You can check both versions on **Overview**. Clear the corresponding static address before setting an initial IPv4 subnet or enabling DHCPv6.

| Settings tab and group | Minimum Core version | Usage |
| --- | --- | --- |
| General Settings → Virtual Addresses | 2.7.1 | IPv4 DHCP accepts an optional initial subnet such as `10.20.0.0/24`. Select **Enable DHCPv6** for automatic IPv6 assignment and optionally set a subnet such as `fd12:3456:789a::/64`. Leave blank for the defaults. Subnets advertised by peers take priority. |
| Connectivity → STUN Servers | 2.7.0 | Enter one `host:port` per IPv6 list entry. Enclose IPv6 addresses in brackets, as in `[2001:db8::1]:3478`. If you set custom UDP STUN servers and need IPv6 STUN, fill in the IPv6 list too. |
| Advanced Settings → Compression Algorithm | 2.7.1 | Select **LZO** for compression. Compression is off by default. |
| Advanced Settings → UDP FEC | 2.7.1 | On lossy links, enable [forward error correction](https://github.com/EasyTier/EasyTier/blob/v2.7.2/docs/udp-fec-design.md) and optionally include KCP or QUIC proxy traffic. Both peers must support it, but only one needs to enable it. Error correction uses extra bandwidth. |

### Connect through DERP

1. [Upgrade every node in the same OSPF topology](upgrade.md#upgrade-to-core-272) to Core 2.7.2 or later. Use the same network name and random network secret on each node. Choose a name of 3 to 64 characters and avoid common names like `default` and `test`. The secret must be at least 16 UTF-8 bytes and include at least two of uppercase letters, lowercase letters, digits and other characters.
2. Under **Settings → General Settings**, expand **DERP** and select **Enable DERP**. Core enables secure mode automatically. Leave **Disable Encryption** unchecked and omit temporary credentials (`--credential`).
3. Add one DERP relay per entry as `derp://host[:port]`, such as `derp://relay.example.org:443`. You can also set **DERP Map** to an HTTP(S) URL or an absolute path to a JSON file on the router, such as `/etc/easytier/derp.json`. Save and apply. Core [reads the map](https://github.com/EasyTier/EasyTier/blob/v2.7.2/docs/overlay-peers.md#using-derp) only at startup, so restart the service after changing the map.

**Disable DERP before rolling back Core.** With DERP enabled, CLI mode refuses to start if the Core version is older than 2.7.2 or cannot be identified. Under **General Settings**, disable DERP and apply the change to resume. The node list and DERP Map stay saved.

### Label port forwarding rules

With Core 2.7.2 or later, go to **Routing and Proxy → Port Forwarding**. Append a space and `# comment` to any URL, as in `tcp://127.0.0.1:8080/10.0.0.8:80 # NAS`. Save and apply to forward `127.0.0.1:8080` on the router to `10.0.0.8:80`. Check the rules with `easytier-cli port-forward list`. After a downgrade, forwarding continues without the comments.

### Add local static DNS records

With Core 2.7.1 or later, select **Accept DNS** under **Advanced Settings → DNS**. Check the **Magic DNS Zone** (default `et.net.`) and add each line as a separate entry under **Static DNS Records**. Names are relative to the zone. Use `@` for the zone itself.

```text
nas A 10.0.0.8
nas AAAA fd00::8
files CNAME nas
```

Save and apply, then run `easytier-cli dns show` on the router to check the loaded records. Test resolution with `nslookup nas.et.net 100.100.100.101`. Records stay local. Other nodes do not receive them. For TXT, MX and [other record types](https://github.com/EasyTier/EasyTier/blob/v2.7.2/docs/magic-dns-records.md), use **Configuration File** mode.

**CLI Arguments** mode merges static records and labeled forwarding rules into the startup arguments via a temporary TOML file. It leaves `/etc/easytier/config.toml` unchanged. Omit `-c`, `--config-file` and `--config-dir` from **Additional Arguments** when using either feature.

### Resolve names on the LAN with dnsmasq

**dnsmasq Forwarding** only previews settings for your zone. Avoid overlapping an existing domain because Magic DNS does not forward queries for missing names in this zone to upstream DNS. Allow private addresses only for a specific suffix you trust. Keep global DNS rebinding protection enabled and leave `/etc/resolv.conf` intact.

Find the [`config dnsmasq` section](https://github.com/openwrt/openwrt/blob/openwrt-24.10/package/network/services/dnsmasq/files/dnsmasq.init) serving your LAN in `/etc/config/dhcp`. For the default zone, add whichever of these lines are missing.

```uci
list server '/et.net/100.100.100.101'
list rebind_domain 'et.net'
```

Run `/etc/init.d/dnsmasq restart`, then check from a LAN client with `nslookup nas.et.net 192.168.1.1`, substituting your router's address. To undo, remove only the entries you added and restart dnsmasq.

## Manage interfaces and firewall rules

In any mode, **Settings → System Integration** provides separate interface and firewall controls. Choose whether peers can access the router. Under **Access Control**, select forwarding directions between EasyTier, LAN, and WAN. Configuration File and Web Console modes use `tun0` for integration and ignore saved CLI interface names and static addresses.

For outbound connections only, set **Connectivity → Listener Ports** to **Do Not Listen**. This preserves ports and mapped addresses, omits their startup arguments, and removes corresponding WAN firewall rules.

## Set up connectivity checks

Under **Settings → System Integration**, enable **Connectivity Check**. In **Check IPs**, add IPv4 targets that normally respond to `ping`. Use four decimal octets without leading zeros or a mask, such as `10.0.0.1`. The interval is 1–60 minutes, defaulting to 2.

Once Core starts, the watchdog restarts EasyTier only if every valid target is unreachable. This also restarts Web if enabled. The watchdog skips checks if no targets are valid or `ping` is unavailable.

## Troubleshoot connections

- While visible, **Overview** updates service status, versions, memory, and traffic every 10 seconds. **Load Peers** shows the total and first five remote peers. Select **Refresh Peers** to update this list.
- In **Diagnostics → Peers**, search nodes, sort by latency or packet loss, and expand **Details** for protocols and traffic. **Copy Raw Output** copies the full response regardless of filters or sorting.
- Select **Routes** for the next hop or **Logs** for the latest 200 matching system log entries. **Log Maintenance → Clear Temporary Log Files** clears only legacy files and preserves system logs.

## Use a keyboard or phone

In **Settings** and **Web Console**, press `Tab` to focus a tab. Switch with the left and right arrows, or jump to the first or last tab with `Home` or `End`. Validation messages appear below each field. On phones, tap to expand peer details or swipe horizontally within wide tables.

## Update Core and CLI online

If you installed Core with `opkg` or `apk`, prefer [updating through the feed](upgrade.md#update-packages). Online installation replaces the binaries directly and leaves the package manager's version records unchanged. A later package upgrade or reinstall may overwrite these files.

1. Open **Overview → Program Management** and find **Core and CLI Update**. CLI goes in the same directory as Core. If you change a path, select **Save Binary Paths** and apply pending LuCI changes. [Back up your existing binaries and configuration](upgrade.md#back-up-before-upgrading) before updating.
2. Select **Check for Updates**. The router queries the official GitHub API for the latest stable EasyTier release and the ZIP checksum for your architecture. Review the version, architecture, download size and release notes. You can also use this process for a first installation. Check again if the results expire after 30 minutes.
3. **Download via** defaults to a direct connection to GitHub. For slow downloads, select `https://gh-proxy.org/` or [use a custom download proxy](#use-a-custom-download-proxy). Proxies handle only ZIP downloads. The router still needs direct access to `api.github.com` for the version and SHA256.
4. Select **Install Core and CLI** and confirm the version, destination paths and custom proxy address (if any). The router verifies the ZIP's SHA256 before installing `easytier-core` and `easytier-cli`. Web and LuCI stay at their current versions.
5. After installation, start or restart EasyTier manually under **Service Status**. Overview shows the version on disk. A running Core uses the new version the next time it starts. Restarting also briefly interrupts Web if enabled.

Checks and installations run only on request. Online installation blocks downgrades, unrecognized Core or CLI versions and unapplied path changes. If replacement fails, the installer restores the previous files. If you discover an incompatibility after restarting, [roll back manually](upgrade.md#roll-back-to-an-earlier-version).

### Use a custom download proxy

Under **Download via**, select **Custom proxy** and enter a trusted proxy address in **HTTPS prefix**, such as `https://proxy.example.org:8443/github`. The address applies only to the current page. Reloading clears it.

Use an HTTPS domain name that resolves to a public IP address. You can include a port and path prefix. IP literals, usernames, passwords, query strings and fragments are unsupported. The router adds a trailing `/` if needed and appends the full GitHub ZIP URL. The custom proxy must return the ZIP directly. The router does not follow redirects from a custom proxy.

## Upload custom binaries

For package manager updates, see the [upgrade guide](upgrade.md). Use manual uploads for custom builds or paths.

1. Open **Overview → Program Management** and find **Manual Installation**. To change a path, enter an absolute path, select **Save Binary Paths**, and apply pending LuCI changes.
2. Verify **Active installation paths**. Peer and route queries require an executable `easytier-cli` in the same directory as `easytier-core`. Install both binaries.
3. Choose a trusted build for your architecture, up to 100 MiB. Select **Upload and Install**. The router checks archive entries and ELF headers, then runs each program with `-V` to verify version output.
4. Start or restart EasyTier after installation.

Upload one ELF binary named `easytier-core`, `easytier-cli`, or `easytier-web-embed`, or a ZIP, TAR, TAR.GZ, or TGZ archive containing only these programs. Each name may appear once.

## Host a Web Console

1. With Web installed, select **Enable EasyTier Web** under **Web Console → General Settings**. Set the protocol and Web service, API, and HTML ports. Leave **HTML Port** empty to disable the page. **Web Console Address Preview** shows the configured address without checking reachability.
2. Set listen addresses and WAN access under **Network and Firewall**. Configure registration and OpenID Connect under **Accounts and Sign-in**.
3. For a gateway, enter a `udp://` or `tcp://` URL matching the service protocol under **Gateway and Webhook**. Gateway requires central network mode with Webhook disabled. Save and apply, then visit the preview address.

With **Web 2.7.2 or later**, enter an address devices can reach under **Network and Firewall → Device Enrollment Address**, such as `udp://et.example.org:22020`. This option (`--config-server-host`) changes the enrollment command shown in the console and leaves the listening address unchanged. Leave it blank to use the API hostname or, if unset, the console hostname.

### Trust additional OIDC audiences

With Web 2.7.2 or later, select **Enable OpenID Connect** under **Accounts and Sign-in**. If the ID token's `aud` includes other audiences such as a project ID, add only those you need to **Trusted Extra Audiences**. Use commas without surrounding spaces, as in `project-id,other-client`. Save and apply.

The token must include this application's client ID and every other audience must match the list. Leave blank to trust no extra audiences. Disabling OIDC or downgrading Web preserves the list and skips it at startup.

## Delete the Web database

**Deletion is permanent.** Disable Web and apply the change. Verify on **Overview** that Web has stopped, then back up the database.

1. Check **Database Path** under **Web Console → Advanced Settings**. An empty path selects `/etc/easytier/et.db`. Apply or discard path changes and reload the page.
2. Under **Database Maintenance**, select **Delete Web Database**. Check the database, `-wal`, and `-shm` paths before confirming. Deletion is limited to databases under `/etc/easytier/` or `/var/lib/easytier/`. Paths cannot traverse symbolic links.
