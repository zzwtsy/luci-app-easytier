# Frequently asked questions

[Project home](../../README_EN.md) · [简体中文](../faq.md)

## Why does installation report an incompatible architecture or missing dependency?

Match the router's full `DISTRIB_ARCH` to the ZIP filename. For example, `aarch64_generic` and `aarch64_cortex-a53` are separate build targets. If `kmod-tun` is missing, check the official OpenWrt feed for your firmware. See the [installation guide](installation.md).

## Where is EasyTier in LuCI?

Check that `luci-app-easytier` is installed, refresh LuCI and open **VPN → EasyTier**. The core package alone does not add a menu entry. If the entry is still missing, check that your account has permission to access EasyTier in LuCI.

## Why is Core missing or failing to start?

| Status | Next step |
| --- | --- |
| Not installed | Under **Overview → Program Management**, verify the active path. The default is `/usr/bin/easytier-core`. If the binary is missing, install a core package or [install Core and CLI online](usage.md#update-core-and-cli-online). |
| Disabled | Select **Enable EasyTier Core** under **Settings → General Settings**, then save and apply. |
| Stopped | On **Overview**, select **Start**. If Web is already running, **Restart** also restarts Web. If Core stops again, check **Diagnostics → Logs**. |

If you upgraded from a version earlier than Core 2.7.0, review the [WireGuard portal and TOML settings](upgrade.md#wireguard-portal-and-toml).

## Why are no peers visible while Core is running?

Select **Load Peers** on **Overview**. This shows the first five remote peers. Open **Diagnostics → Peers** for the full list.

- If the query fails, check that `easytier-cli` and `easytier-core` are executable and in the same directory.
- If the query succeeds but returns no remote peers, check the network name, secret and initial peer addresses on both sides. Look for connection errors under **Diagnostics → Logs**.

## Why did saving the TOML file have no effect?

Select **Configuration File** as the startup method under **Settings → General Settings**. Apply pending changes and restart the service. Core reads `/etc/easytier/config.toml` at startup. Restarting also affects the self-hosted Web service.

## Why does the update check fail even with a download proxy?

The proxy handles only ZIP downloads. The router needs a direct HTTPS connection to `api.github.com` to fetch the version and SHA256. Check the router's DNS, clock and network connection. If the ZIP checksum fails, switch to a direct connection and repeat the check and download. If the router cannot reach the API, download and verify the official binaries on another device and [upload them manually](usage.md#upload-custom-binaries).

## Why does the updater ask me to check paths and permissions?

Use the default paths `/usr/bin/easytier-core` and `/usr/bin/easytier-cli` where possible. Keep both filenames if you use a custom directory. The directory must exist and be writable by root. Root must own the directory, its parents and any existing programs. Deny write access to the group and others. For temporary storage, use a private subdirectory under `/tmp`. Avoid symbolic links in either path and make sure the Web path does not point to either binary. After editing a path, save and apply the change, then check again.

## Why does Program Management reject my ZIP?

[This project's release archives](https://github.com/zzwtsy/luci-app-easytier/releases) contain IPK or APK files. Extract them and use the package manager. **Program Management** accepts executables or archives containing them. Check the [file names, formats and size limit](usage.md#upload-custom-binaries).

## Does the no-web package support remote configuration?

Yes. Choose **Web Console** as the startup method under **Settings → General Settings** and enter the remote configuration address. You only need the local Web binary to [host a Web Console](usage.md#host-a-web-console) on your router.

## Why do Core and Web restart together?

The restart buttons on Overview and Configuration File affect the entire EasyTier service. For periodic restarts, check **Settings → System Integration → Connectivity Check**. The service restarts when every valid target fails to respond to `ping`. Choose [IPv4 targets](usage.md#set-up-connectivity-checks) that normally respond.
