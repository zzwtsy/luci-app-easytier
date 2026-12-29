# Frequently asked questions

[Project home](../../README_EN.md) · [简体中文](../faq.md)

## Why does installation report an incompatible architecture or missing dependency?

Match the router's full `DISTRIB_ARCH` to the ZIP filename. For example, `aarch64_generic` and `aarch64_cortex-a53` are separate build targets. If `kmod-tun` is missing, check the official OpenWrt feed for your firmware. See the [installation guide](installation.md).

## Where is EasyTier in LuCI?

Check that `luci-app-easytier` is installed, refresh LuCI and open **VPN → EasyTier**. The core package alone does not add a menu entry. If the entry is still missing, check that your account has permission to access EasyTier in LuCI.

## Why is Core missing or failing to start?

| Status | Next step |
| --- | --- |
| Not installed | Check that a core package is installed. Under **Overview → Program Management**, verify the active path. The default is `/usr/bin/easytier-core`. |
| Disabled | Select **Enable EasyTier Core** under **Settings → General Settings**, then save and apply. |
| Stopped | On **Overview**, select **Start**. If Web is already running, **Restart** also restarts Web. If Core stops again, check **Diagnostics → Logs**. |

After upgrading to Core 2.7.0, review the [WireGuard portal and TOML settings](upgrade.md#wireguard-portal-and-toml).

## Why are no peers visible while Core is running?

Select **Load Peers** on **Overview**. This shows the first five remote peers. Open **Diagnostics → Peers** for the full list.

- If the query fails, check that `easytier-cli` and `easytier-core` are executable and in the same directory.
- If the query succeeds but returns no remote peers, check the network name, secret and initial peer addresses on both sides. Look for connection errors under **Diagnostics → Logs**.

## Why did saving the TOML file have no effect?

Select **Configuration File** as the startup method under **Settings → General Settings**. Apply pending changes and restart the service. Core reads `/etc/easytier/config.toml` at startup. Restarting also affects the self-hosted Web service.

## Why does Program Management reject my ZIP?

[This project's release archives](https://github.com/zzwtsy/luci-app-easytier/releases) contain IPK or APK files. Extract them and use the package manager. **Program Management** accepts executables or archives containing them. Check the [file names, formats and size limit](usage.md#upload-custom-binaries).

## Does the no-web package support remote configuration?

Yes. Choose **Web Console** as the startup method under **Settings → General Settings** and enter the remote configuration address. You only need the local Web binary to [host a Web Console](usage.md#host-a-web-console) on your router.

## Why do Core and Web restart together?

The restart buttons on Overview and Configuration File affect the entire EasyTier service. For periodic restarts, check **Settings → System Integration → Connectivity Check**. The service restarts when every valid target fails to respond to `ping`. Choose [IPv4 targets](usage.md#set-up-connectivity-checks) that normally respond.
