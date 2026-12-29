# User guide

[Project home](../../README_EN.md) · [简体中文](../usage.md)

Open **VPN → EasyTier → Overview** in LuCI. If Core shows **Not installed**, follow the [installation guide](installation.md) or upload a custom build under **Program Management**.

## Start Core and verify the connection

1. Under **Settings → General Settings**, select **Enable EasyTier Core** and set **Startup Method** to **CLI Arguments**.
2. Match your other nodes' **Network Name** and **Network Secret**. Add initial addresses under **Peer Nodes**. Select **Enable DHCP** or enter an unused virtual IPv4 address.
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

## Upload custom binaries

For package manager updates, see the [upgrade guide](upgrade.md). Use manual uploads for custom builds or paths.

1. Open **Overview → Program Management**. To change a path, enter an absolute path, select **Save Binary Paths**, and apply pending LuCI changes.
2. Verify **Active installation paths**. Peer and route queries require an executable `easytier-cli` in the same directory as `easytier-core`. Install both binaries.
3. Choose a trusted build for your architecture, up to 100 MiB. Select **Upload and Install**. The router checks archive entries and ELF headers, then runs each program with `-V` to verify version output.
4. Start or restart EasyTier after installation.

Upload one ELF binary named `easytier-core`, `easytier-cli`, or `easytier-web-embed`, or a ZIP, TAR, TAR.GZ, or TGZ archive containing only these programs. Each name may appear once.

## Host a Web Console

1. With Web installed, select **Enable EasyTier Web** under **Web Console → General Settings**. Set the protocol and Web service, API, and HTML ports. Leave **HTML Port** empty to disable the page. **Web Console Address Preview** shows the configured address without checking reachability.
2. Set listen addresses and WAN access under **Network and Firewall**. Configure registration and OpenID Connect under **Accounts and Sign-in**.
3. For a gateway, enter a `udp://` or `tcp://` URL matching the service protocol under **Gateway and Webhook**. Gateway requires central network mode with Webhook disabled. Save and apply, then visit the preview address.

## Delete the Web database

**Deletion is permanent.** Disable Web and apply the change. Verify on **Overview** that Web has stopped, then back up the database.

1. Check **Database Path** under **Web Console → Advanced Settings**. An empty path selects `/etc/easytier/et.db`. Apply or discard path changes and reload the page.
2. Under **Database Maintenance**, select **Delete Web Database**. Check the database, `-wal`, and `-shm` paths before confirming. Deletion is limited to databases under `/etc/easytier/` or `/var/lib/easytier/`. Paths cannot traverse symbolic links.
