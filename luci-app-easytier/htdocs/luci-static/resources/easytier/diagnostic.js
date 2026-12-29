'use strict';
'require baseclass';
'require easytier.common as easytier';
'require easytier.peers as peerData';

// 与 rpc 辅助程序中的子命令白名单保持一致，菜单和请求都以此为准。
var groups = [
	{ label: _('Quick Access'), items: [
		{ key: 'peer', label: _('Peers'), json: true },
		{ key: 'route', label: _('Routes'), json: true },
		{ key: 'log', label: _('Logs') }
	] },
	{ label: _('Connectivity'), items: [
		{ key: 'node', label: _('Node') },
		{ key: 'connector', label: _('Connectors') },
		{ key: 'stun', label: _('STUN') },
		{ key: 'peer-center', label: _('Peer Center') },
		{ key: 'mapped-listener', label: _('Mapped Listeners') }
	] },
	{ label: _('Services'), items: [
		{ key: 'vpn-portal', label: _('VPN Portal') },
		{ key: 'proxy', label: _('Proxy') }
	] },
	{ label: _('Statistics'), items: [
		{ key: 'stats', label: _('Statistics') },
		{ key: 'acl', label: _('ACL Statistics') }
	] }
];

var sources = groups.flatMap(function(group) { return group.items; });

function findSource(name) {
	return sources.find(function(item) { return item.key === name; });
}

var metricTranslations = {
	"traffic_control_bytes_rx": _("Traffic Control Bytes RX"),
	"traffic_control_bytes_tx": _("Traffic Control Bytes TX"),
	"traffic_control_bytes_forwarded": _("Traffic Control Bytes Forwarded"),
	"traffic_control_bytes_rx_by_instance": _("Traffic Control Bytes RX By Instance"),
	"traffic_control_bytes_tx_by_instance": _("Traffic Control Bytes TX By Instance"),
	"traffic_control_packets_rx": _("Traffic Control Packets RX"),
	"traffic_control_packets_tx": _("Traffic Control Packets TX"),
	"traffic_control_packets_forwarded": _("Traffic Control Packets Forwarded"),
	"traffic_control_packets_rx_by_instance": _("Traffic Control Packets RX By Instance"),
	"traffic_control_packets_tx_by_instance": _("Traffic Control Packets TX By Instance"),
	"traffic_bytes_rx_by_instance": _("Traffic Bytes RX By Instance"),
	"traffic_bytes_tx_by_instance": _("Traffic Bytes TX By Instance"),
	"traffic_packets_rx_by_instance": _("Traffic Packets RX By Instance"),
	"traffic_packets_tx_by_instance": _("Traffic Packets TX By Instance"),
	"traffic_bytes_foreign_forward_rx": _("Traffic Bytes Foreign Forward RX"),
	"traffic_bytes_foreign_forward_tx": _("Traffic Bytes Foreign Forward TX"),
	"traffic_bytes_foreign_forward_forwarded": _("Traffic Bytes Foreign Forward Forwarded"),
	"traffic_packets_foreign_forward_rx": _("Traffic Packets Foreign Forward RX"),
	"traffic_packets_foreign_forward_tx": _("Traffic Packets Foreign Forward TX"),
	"traffic_packets_foreign_forward_forwarded": _("Traffic Packets Foreign Forward Forwarded"),
	"peer_rpc_errors": _("Peer RPC Errors"),
	"tcp_proxy_connect": _("TCP Proxy Connect"),
	"udp_broadcast_relay_packets_captured": _("UDP Broadcast Relay Packets Captured"),
	"udp_broadcast_relay_packets_forwarded": _("UDP Broadcast Relay Packets Forwarded"),
	"udp_broadcast_relay_packets_forward_failed": _("UDP Broadcast Relay Packets Forward Failed"),
	"udp_broadcast_relay_packets_ignored": _("UDP Broadcast Relay Packets Ignored"),
	"vpn_portal_client": _("VPN Portal Client"),
	"vpn_portal_client_bytes_rx": _("VPN Portal Client Bytes RX"),
	"vpn_portal_client_bytes_tx": _("VPN Portal Client Bytes TX"),
	"vpn_portal_client_packets_rx": _("VPN Portal Client Packets RX"),
	"vpn_portal_client_packets_tx": _("VPN Portal Client Packets TX"),
	"compression_algo": _("Compression Algorithm"),
	"direction": _("Direction"),
	"dst_ip": _("Destination IP"),
	"mapped_dst_ip": _("Mapped Destination IP"),
	"error_type": _("Error Type"),
	"protocol": _("Protocol"),
	"from_instance_id": _("From Instance ID"),
	"to_instance_id": _("To Instance ID")
};

var aclFieldTranslations = {
	"name": _("Name"),
	"prio": _("Priority"),
	"action": _("Action"),
	"enabled": _("Enabled"),
	"proto": _("Protocol"),
	"ports": _("Ports"),
	"src_ports": _("Source Ports"),
	"src_ips": _("Source IPs"),
	"dst_ips": _("Destination IPs"),
	"stateful": _("Stateful"),
	"rate": _("Rate Limit"),
	"burst": _("Burst Limit"),
	"pkts": _("Packets"),
	"bytes": _("Bytes"),
	"src": _("Source Address"),
	"dst": _("Destination Address"),
	"state": _("State"),
	"created": _("Created"),
	"last_seen": _("Last Seen")
};

var aclValueTranslations = {
	"Allow": _("Allow"),
	"Drop": _("Drop (no response)"),
	"Noop": _("Noop"),
	"Any": _("Any"),
	"Unspecified": _("Unspecified"),
	"New": _("New"),
	"Established": _("Established"),
	"Related": _("Related"),
	"Invalid": _("Invalid"),
	"<default/none>": _("Default / None")
};

function translateOutput(text, source) {
	if (source === 'stats') {
		return text.replace(/\b[a-z][a-z0-9_]+\b/g, function(token) {
			var translation = metricTranslations[token];
			return typeof translation === 'string' ? translation : token;
		});
	}
	if (source === 'acl') {
		text = text.replace(/\b(action|proto|state): (Allow|Drop|Noop|Any|Unspecified|New|Established|Related|Invalid)\b/g, function(match, field, value) {
			return field + ': ' + aclValueTranslations[value];
		});
		text = text.replace(/\b(name|prio|action|enabled|proto|ports|src_ports|src_ips|dst_ips|stateful|rate|burst|pkts|bytes|src|dst|state|created|last_seen): /g, function(match, field) {
			return aclFieldTranslations[field] + ': ';
		});
		return text.replace(/<default\/none>/g, aclValueTranslations['<default/none>']);
	}
	return text;
}

function queryResult(result, source, json) {
	var text = result && result.output;
	if (typeof text !== 'string')
		throw new Error(_('Invalid reply from EasyTier helper'));

	// 旧版辅助程序仅返回 output。缺少程序和运行环境时无需再查询纯文本。
	if (source !== 'log') {
		switch (text) {
		case 'EasyTier Core is not running': throw new Error(_('EasyTier Core is not running'));
		case 'The timeout utility is unavailable': throw new Error(_('The timeout utility is unavailable'));
		case 'easytier-cli is not installed': throw new Error(_('easytier-cli is not installed'));
		}
	}
	if (json) {
		if (result.success === false)
			return null;
		var rows;
		try {
			rows = peerData.extractRows(JSON.parse(text), source);
		}
		catch (e) { return null; }
		if (!rows)
			return null;
		if (rows.length)
			return { text: text, rows: rows };
		text = '';
	}
	else if (result.success === false)
		throw new Error(text.trim() || _('EasyTier status request failed'));

	if (!text.trim())
		return { text: '', display: source === 'log' ? _('No EasyTier log entries are available.') : _('No information available') };
	return { text: text, display: translateOutput(text, source) };
}

async function query(source, obsolete) {
	var selected = findSource(source);
	if (!selected)
		throw new Error(_('EasyTier status request failed'));

	if (selected.json) {
		var reply = await easytier.read('conninfo', [source, 'json']);
		// 如果已切换来源，略过纯文本回退，让下一条查询尽快运行。
		if (obsolete())
			return null;
		var result = queryResult(reply, source, true);
		if (result)
			return result;
	}
	var plain = source === 'log' ? await easytier.read('logs', ['core']) : await easytier.read('conninfo', [source]);
	return queryResult(plain, source, false);
}

return baseclass.extend({
	groups: groups,
	findSource: findSource,
	query: query
});
