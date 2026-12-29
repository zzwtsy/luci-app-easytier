'use strict';
'require view';
'require form';
'require uci';
'require validation';
'require easytier.common as easytier';
'require easytier.cli_validation as cliValidation';
'require easytier.settings as settings';

function add(section, tab, type, name, title, description, datatype) {
	var option = section.taboption(tab, type, name, title, description);
	// 切换启动方式或关闭子功能时保留已保存的值，服务端按当前模式和开关决定是否使用。
	option.retain = true;
	if (datatype)
		option.datatype = datatype;
	return option;
}

function addStoredFlag(section, tab, name, title, defaultValue, description) {
	var option = add(section, tab, form.Flag, name, title, description);
	option.default = defaultValue;
	// 服务端对缺失键有默认值和迁移逻辑，因此 0 和 1 都需要明确写入。
	option.rmempty = false;
	return option;
}

function addValues(section, tab, name, title, description, values, defaultValue) {
	var option = add(section, tab, form.ListValue, name, title, description);
	values.forEach(function(value) { option.value(value[0], value[1]); });
	if (defaultValue != null)
		option.default = defaultValue;
	return option;
}

function validateList(option, valid, error, validateEntries) {
	option.validate = function(sectionId, value) {
		var entries = Array.isArray(value) ? value : [value];
		if (!entries.every(function(entry) { return !entry || valid(entry, sectionId); }))
			return error;
		return validateEntries ? validateEntries(entries) : true;
	};
	// DynamicList 的表单值不含无效草稿，保存时同时检查已有条目和添加框。
	option.getValidationError = function(sectionId) {
		var field = this.map.findElement('data-field', this.cbid(sectionId));
		var input = field && field.querySelector('input[type="text"]');
		var result = this.validate(sectionId, this.formvalue(sectionId));
		if (result === true && input)
			result = this.validate(sectionId, input.value);
		return result === true ? '' : result;
	};
	option.isValid = function(sectionId) { return !this.getValidationError(sectionId); };
}

function groups(supportsDerp) {
	return {
		enabled: [_('Service')],
		web_config: [_('Web Console')],
		network_name: [_('Network Identity')],
		ip_dhcp: [_('Virtual Addresses')],
		peeradd: [_('Peer Connections')],
		derp_enabled: ['DERP', supportsDerp],
		external_node: [_('More Network Options'), true],
		default_protocol: [_('Protocol and Listeners')],
		ws_port: [_('Additional Listeners'), true],
		disable_p2p: [_('P2P and NAT Traversal'), true],
		stun_servers: [_('STUN Servers'), true],
		proxy_network: [_('Subnets and Routes')],
		socks_port: [_('Proxy and Port Forwarding')],
		relay_all: [_('Relay and Bandwidth Limits'), true],
		kcp_proxy: [_('KCP and QUIC'), true],
		disable_encryption: [_('Encryption and Privacy')],
		rpc_portal: [_('Access Control')],
		vpn_portal: [_('WireGuard VPN Portal'), true],
		auto_config_interface: [_('OpenWrt Interface')],
		auto_config_firewall: [_('Firewall')],
		check: [_('Service Monitoring')],
		multi_thread: [_('Performance')],
		enable_udp_fec: ['UDP FEC', true],
		smoltcp: [_('Network Stack'), true],
		accept_dns: [_('DNS'), true],
		extra_args: [_('Additional Arguments'), true]
	};
}

function addAddresses(s, supportsSubnets) {
	add(s, 'general', form.Flag, 'ip_dhcp', _('Enable DHCP'), _('Obtain the virtual IPv4 address from EasyTier.')).depends('etcmd', 'etcmd');
	if (supportsSubnets) {
		var v4 = add(s, 'general', form.Value, 'dhcp_cidr', _('Initial IPv4 Subnet'),
			_('Optional. Peer-advertised subnets take priority.'));
		v4.placeholder = '10.126.126.0/24';
		v4.depends({ etcmd: 'etcmd', ip_dhcp: '1' });
		v4.validate = function(sectionId, value) {
			if (!value)
				return true;
			if (s.formvalue(sectionId, 'ipaddr'))
				return _('Clear the static IPv4 address to set an initial DHCP subnet.');
			return cliValidation.validSubnet(value, false) || _('Enter an IPv4 network address with a prefix from /0 to /30.');
		};
	}
	add(s, 'general', form.Value, 'ipaddr', _('Interface IPv4 Address'), _('Leave empty for DHCP or forwarding only.'), 'ip4addr').depends('etcmd', 'etcmd');
	if (supportsSubnets) {
		add(s, 'general', form.Flag, 'dhcpv6', _('Enable DHCPv6'), _('Obtain the virtual IPv6 address from EasyTier.')).depends('etcmd', 'etcmd');
		var v6 = add(s, 'general', form.Value, 'dhcpv6_cidr', _('Initial IPv6 Subnet'),
			_('Optional. Peer-advertised subnets take priority.'));
		v6.placeholder = 'fd6b:8c2d:91e4::/64';
		v6.depends({ etcmd: 'etcmd', dhcpv6: '1' });
		v6.validate = function(sectionId, value) {
			if (s.formvalue(sectionId, 'ip6addr'))
				return _('Clear the static IPv6 address to use DHCPv6.');
			return !value || cliValidation.validSubnet(value, true) ||
				_('Enter an IPv6 network within fc00::/7 or 2000::/3 with a prefix no longer than /126.');
		};
	}
	add(s, 'general', form.Value, 'ip6addr', _('Interface IPv6 Address'), _('Optional address for dual-stack operation.'), 'ip6addr').depends('etcmd', 'etcmd');
}

function addDerp(s, name, secret) {
	var enabled = add(s, 'general', form.Flag, 'derp_enabled', _('Enable DERP'),
		_('Upgrade every node in the OSPF topology before enabling DERP. Core enables secure mode automatically.'));
	enabled.depends('etcmd', 'etcmd');
	var peers = add(s, 'general', form.DynamicList, 'derp_peers', _('DERP Nodes'));
	peers.placeholder = 'derp://relay.example.org:443';
	peers.depends({ etcmd: 'etcmd', derp_enabled: '1' });
	validateList(peers, cliValidation.validDerpPeer, _('Use derp://HOST or derp://HOST:PORT.'));
	var map = add(s, 'general', form.Value, 'derp_map', _('DERP Map'),
		_('Core reads the JSON map once at startup. You can also enter individual nodes above.'));
	map.placeholder = 'https://example.org/derp.json';
	map.depends({ etcmd: 'etcmd', derp_enabled: '1' });
	name.validate = function(sectionId, value) {
		return enabled.formvalue(sectionId) !== '1' || cliValidation.validDerpName(value) ||
			_('Use 3 to 64 characters. DERP rejects default, easytier, mesh, network, test and vpn.');
	};
	secret.validate = function(sectionId, value) {
		return enabled.formvalue(sectionId) !== '1' || cliValidation.validDerpSecret(value) ||
			_('DERP requires at least 16 UTF-8 bytes and two character types among uppercase, lowercase, numbers and other characters.');
	};
	map.validate = function(sectionId, value) {
		if (!value && !(peers.formvalue(sectionId) || []).length)
			return _('Add a DERP node or enter a DERP map.');
		if (value && !cliValidation.validDerpMap(value))
			return _('Enter an HTTP(S) URL or an absolute path to a JSON file.');
		if (s.formvalue(sectionId, 'disable_encryption') === '1')
			return _('Enable encryption on the Security tab to use DERP.');
		if (cliValidation.derpConflict(s.formvalue(sectionId, 'extra_args') || []))
			return _('Check Additional Arguments. DERP requires encryption and secure mode, and cannot use --credential.');
		return true;
	};
}

function addGeneral(s, features, saved) {
	addStoredFlag(s, 'general', 'enabled', _('Enable EasyTier Core'), '0');
	addValues(s, 'general', 'etcmd', _('Startup Method'), _('Choose CLI arguments, TOML file, or Web Console configuration.'), [
		['etcmd', _('CLI Arguments')], ['config', _('Configuration File')], ['web', _('Web Console')]
	], 'etcmd');
	addValues(s, 'general', 'log', _('Program Log Level'), null, settings.logLevels, 'off');

	var file = s.taboption('general', form.DummyValue, '_config_file', _('Configuration File'),
		_('Core checks this file before startup. Apply changes to the startup method before restarting.'));
	file.default = '/etc/easytier/config.toml';
	file.href = L.url('admin/vpn/easytier/toml');
	file.depends('etcmd', 'config');

	var webConfig = add(s, 'general', form.Value, 'web_config', _('Web Configuration Address'), _('Use a full URL such as udp://config-server.easytier.cn:22020/username. Legacy official usernames are expanded automatically.'));
	webConfig.placeholder = 'udp://config-server.easytier.cn:22020/username';
	webConfig.depends('etcmd', 'web');
	var machine = s.taboption('general', form.DummyValue, '_machine_id', _('Machine ID'),
		_('Core connects to a configuration server. The self-hosted Web service is optional.'));
	machine.default = _('Manage Machine ID');
	machine.href = L.url('admin/vpn/easytier/toml') + '#easytier-machine-id';
	machine.depends('etcmd', 'web');

	if (!features.derp) {
		var notice = s.taboption('general', form.DummyValue, '_core_features', _('Core Compatibility'));
		notice.default = _('Install Core 2.7.2 or later to access all options. Saved settings are preserved.');
		notice.depends('etcmd', 'etcmd');
	}
	var networkName = add(s, 'general', form.Value, 'network_name', _('Network Name'), _('Identifies the virtual network.'));
	networkName.password = true;
	networkName.maxlength = 64;
	networkName.depends('etcmd', 'etcmd');
	var secret = add(s, 'general', form.Value, 'network_secret', _('Network Secret'), _('Shared secret used to authenticate this node.'));
	secret.password = true;
	secret.maxlength = 128;
	secret.depends('etcmd', 'etcmd');
	var hostname = add(s, 'general', form.Value, 'desvice_name', _('Hostname'), _('Name shown to other nodes.'));
	hostname.depends('etcmd', 'web');
	hostname.depends('etcmd', 'etcmd');
	addAddresses(s, features.dhcp);
	add(s, 'general', form.DynamicList, 'peeradd', _('Peer Nodes'), _('Initial peer addresses.')).depends('etcmd', 'etcmd');
	if (features.derp)
		addDerp(s, networkName, secret);
	else if (saved.derp_enabled === '1')
		add(s, 'general', form.Flag, 'derp_enabled', _('Enable DERP'),
			_('Disable DERP before starting an older Core.')).depends('etcmd', 'etcmd');
	add(s, 'general', form.Value, 'external_node', _('External Node'), _('Optional public address advertised by this node.')).depends('etcmd', 'etcmd');
	add(s, 'general', form.Value, 'instance_name', _('Instance Name'), _('Distinguishes multiple EasyTier instances on this device.')).depends('etcmd', 'etcmd');
}

function addConnections(s, features) {
	addValues(s, 'listeners', 'default_protocol', _('Default Protocol'), null, [
		['-', _('Default')], ['tcp', 'TCP'], ['udp', 'UDP'], ['ws', 'WS'], ['wss', 'WSS']
	], '-').depends('etcmd', 'etcmd');
	addValues(s, 'listeners', 'listenermode', _('Listener Ports'), _('Disable listeners when this node only connects to peers.'), [
		['ON', _('Listen')], ['OFF', _('Do Not Listen')]
	], 'ON').depends('etcmd', 'etcmd');
	[
		['tcp_port', _('TCP/UDP Port')], ['udp_port', _('UDP Port')], ['ws_port', _('WS Port')], ['wss_port', _('WSS Port')],
		['wg_port', _('WireGuard Port')], ['quic_port', _('QUIC Port')]
	].forEach(function(item) {
		var o = add(s, 'listeners', form.Value, item[0], item[1], item[0] === 'udp_port' ? _('Use a different port for an additional UDP listener.') : null, 'port');
		o.depends({ listenermode: 'ON', etcmd: 'etcmd' });
	});
	var mapped = add(s, 'listeners', form.DynamicList, 'mapped_listeners', _('Mapped Listener Addresses'), _('Public addresses for listening ports.'));
	mapped.depends({ listenermode: 'ON', etcmd: 'etcmd' });
	[
		['disable_p2p', _('Disable P2P')], ['p2p_only', _('P2P Only')],
		['lazy_p2p', _('Lazy P2P')], ['need_p2p', _('Need P2P')],
		['disable_udp', _('Disable UDP Hole Punching')], ['disable_tcp', _('Disable TCP Hole Punching')],
		['disable_sym', _('Disable Symmetric NAT Hole Punching')]
	].forEach(function(item) { add(s, 'listeners', form.Flag, item[0], item[1]).depends('etcmd', 'etcmd'); });
	add(s, 'listeners', form.Flag, 'disable_upnp', _('Disable UPnP'), _('Disable automatic UPnP and NAT-PMP listener port mapping. Requires EasyTier 2.7.0.')).depends('etcmd', 'etcmd');
	add(s, 'listeners', form.DynamicList, 'stun_servers', _('STUN Servers'), _('Custom UDP STUN servers in HOST:PORT format. Leave empty for built-in defaults.')).depends('etcmd', 'etcmd');
	if (features.stun6) {
		var stun = add(s, 'listeners', form.DynamicList, 'stun_servers_v6', _('STUN Servers (IPv6)'),
			_('Set IPv6 servers here if you customize UDP STUN and still need IPv6 discovery.'));
		stun.placeholder = '[2001:db8::1]:3478';
		stun.depends('etcmd', 'etcmd');
		validateList(stun, function(value) { return settings.validHostPort(value, true); },
			_('Enter HOST:PORT. Enclose IPv6 addresses in brackets.'));
	}
	add(s, 'listeners', form.DynamicList, 'tcp_stun_servers', _('STUN Servers (TCP)'), _('Custom TCP STUN servers in HOST:PORT format. Leave empty for built-in defaults.')).depends('etcmd', 'etcmd');
}

function addRouting(s, features) {
	add(s, 'relay', form.DynamicList, 'proxy_network', _('Subnet Proxy'), _('Local networks exported to EasyTier peers.')).depends('etcmd', 'etcmd');
	add(s, 'relay', form.Flag, 'proxy_forward', _('Disable Built-in NAT')).depends('etcmd', 'etcmd');
	add(s, 'relay', form.Flag, 'exit_node', _('Enable Exit Node')).depends('etcmd', 'etcmd');
	add(s, 'relay', form.DynamicList, 'exit_nodes', _('Exit Node Addresses'), _('Virtual IPv4 addresses of exit nodes.')).depends('etcmd', 'etcmd');
	add(s, 'relay', form.DynamicList, 'manual_routes', _('Manual Routes'), _('Route CIDR entries.')).depends('etcmd', 'etcmd');
	add(s, 'relay', form.Value, 'socks_port', _('SOCKS5 Port'), _('Leave empty to disable SOCKS5.'), 'port').depends('etcmd', 'etcmd');
	var forward = add(s, 'relay', form.DynamicList, 'port_forward', _('Port Forwarding'), features.comments
		? _('Append a space and # to add a comment, for example tcp://127.0.0.1:8080/10.0.0.8:80 # NAS.')
		: _('Port forwarding remains active. Comments require Core 2.7.2 or later.'));
	forward.depends('etcmd', 'etcmd');
	forward.placeholder = 'tcp://127.0.0.1:8080/10.0.0.8:80';
	validateList(forward, cliValidation.validForward, _('Use tcp://IP:PORT/IP:PORT or udp://IP:PORT/IP:PORT followed by a space, # and a non-empty comment.'));
	add(s, 'relay', form.Flag, 'relay_all', _('Allow Forwarding from All Peers')).depends('etcmd', 'etcmd');
	var relay = add(s, 'relay', form.Flag, 'relay_network', _('Limit Forwarded Networks'));
	relay.depends('etcmd', 'etcmd');
	var whitelist = add(s, 'relay', form.DynamicList, 'whitelist', _('Whitelisted Networks'), _('Empty list disables forwarding.'));
	whitelist.depends({ relay_network: '1', etcmd: 'etcmd' });
	add(s, 'relay', form.Value, 'foreign_relay_bps_limit', _('Foreign Relay Bandwidth Limit'), null, 'uinteger').depends('etcmd', 'etcmd');
	add(s, 'relay', form.Value, 'instance_recv_bps_limit', _('Instance Receive Rate Limit'), _('Maximum inbound bytes per second for this instance. Leave empty for no limit.'), 'uinteger').depends('etcmd', 'etcmd');
	[
		['kcp_proxy', _('Enable KCP Proxy')], ['kcp_input', _('Disable KCP Input')],
		['quic_proxy', _('Enable QUIC Proxy')], ['quic_input', _('Disable QUIC Input')],
		['relay_kcp', _('Enable Foreign Network KCP Relay')], ['disable_relay_kcp', _('Disable Relay KCP')],
		['relay_quic', _('Enable Foreign Network QUIC Relay')], ['disable_relay_quic', _('Disable Relay QUIC')]
	].forEach(function(item) { add(s, 'relay', form.Flag, item[0], item[1]).depends('etcmd', 'etcmd'); });
}

function addSecurity(s) {
	add(s, 'security', form.Flag, 'disable_encryption', _('Disable Encryption')).depends('etcmd', 'etcmd');
	addValues(s, 'security', 'encryption_algorithm', _('Encryption Algorithm'), null, [
		['xor', 'xor'], ['chacha20', 'chacha20'], ['aes-gcm', 'aes-gcm'], ['aes-256-gcm', 'aes-256-gcm'],
		['openssl-aes-gcm', 'openssl-aes-gcm'], ['openssl-chacha20', 'openssl-chacha20'], ['openssl-aes-256-gcm', 'openssl-aes-256-gcm']
	], 'aes-gcm').depends('etcmd', 'etcmd');
	add(s, 'security', form.Flag, 'private_mode', _('Private Mode')).depends('etcmd', 'etcmd');
	add(s, 'security', form.Value, 'rpc_portal', _('RPC Portal Port'), _('Local management port used by easytier-cli.'), 'port').depends('etcmd', 'etcmd');
	add(s, 'security', form.Value, 'rpc_portal_whitelist', _('RPC Access Whitelist'), _('Comma-separated client address ranges.')).depends('etcmd', 'etcmd');
	add(s, 'security', form.Value, 'udp_white_port', _('UDP Port Whitelist')).depends('etcmd', 'etcmd');
	add(s, 'security', form.Value, 'tcp_white_port', _('TCP Port Whitelist')).depends('etcmd', 'etcmd');

	var portal = add(s, 'security', form.Value, 'vpn_portal', _('VPN Portal Listen Address'), _('EasyTier 2.7.0 requires wg://IP:PORT, a non-empty network secret, a portal private key and named clients. Migrate old CIDR URLs and export new client configurations.'));
	portal.placeholder = 'wg://0.0.0.0:51820';
	portal.depends('etcmd', 'etcmd');
	portal.validate = function(sectionId, value) {
		if (!value)
			return true;
		var match = /^wg:\/\/(\[[^\]]+\]|[^:\/\s?#@]+):([0-9]+)$/.exec(value);
		if (!match || !(match[1][0] === '[' ? validation.parseIPv6(match[1].slice(1, -1)) : validation.parseIPv4(match[1])) || +match[2] < 1 || +match[2] > 65535)
			return _('Use wg://IP:PORT without a client CIDR path.');
		return privateKey.formvalue(sectionId) ? true : _('A VPN portal private key is required.');
	};
	var privateKey = add(s, 'security', form.Value, 'vpn_portal_private_key', _('VPN Portal Private Key'), _('Base64 encoded 32-byte WireGuard private key. Passed through the process environment.'));
	privateKey.password = true;
	privateKey.depends({ etcmd: 'etcmd', vpn_portal: /.+/ });
	privateKey.validate = function(sectionId, value) {
		if (!value)
			return portal.formvalue(sectionId) ? _('A VPN portal private key is required.') : true;
		return /^[A-Za-z0-9+\/]{42}[AEIMQUYcgkosw048]=$/.test(value) ? true : _('Enter a base64 encoded 32-byte WireGuard private key.');
	};
	var clients = add(s, 'security', form.DynamicList, 'vpn_portal_clients', _('VPN Portal Clients'), _('One named WireGuard client per entry: NAME=IPv4/PREFIX, for example client1=10.14.14.1/24. Requires EasyTier 2.7.0.'));
	clients.placeholder = 'client1=10.14.14.1/24';
	clients.depends({ etcmd: 'etcmd', vpn_portal: /.+/ });
	clients.validate = function(sectionId, value) {
		var entries = Array.isArray(value) ? value : [value];
		return entries.every(function(entry) {
			if (!entry)
				return true;
			var match = /^[A-Za-z0-9][A-Za-z0-9-]*=([0-9.]+)\/([0-9]{1,2})$/.exec(entry);
			return match && validation.parseIPv4(match[1]) && +match[2] <= 32;
		}) ? true : _('Use NAME=IPv4/PREFIX; names may contain letters, digits and dashes.');
	};
}

function addIntegration(s) {
	// 接口、防火墙和连通性检查独立于启动方式，适用于由外部自行管理网络的部署。
	addStoredFlag(s, 'network', 'auto_config_interface', _('Manage EasyTier Network Interface'), '1');
	add(s, 'network', form.Value, 'tunname', _('Virtual Interface Name'), _('TUN device name.')).depends('etcmd', 'etcmd');
	add(s, 'network', form.Value, 'mtu', _('MTU'), null, 'range(1,1500)').depends('etcmd', 'etcmd');
	add(s, 'network', form.Value, 'interface_netmask', _('Interface IPv4 Netmask'), null, 'ip4addr')
		.depends({ etcmd: 'etcmd', auto_config_interface: '1', ipaddr: /.+/ });
	addStoredFlag(s, 'network', 'auto_config_firewall', _('Manage EasyTier Firewall Rules'), '1');
	addStoredFlag(s, 'network', 'allow_router_input', _('Allow EasyTier Nodes to Access Router Services'), '0',
		_('Allow nodes in the EasyTier network to reach services on the router itself.')).depends('auto_config_firewall', '1');
	var forward = add(s, 'network', form.MultiValue, 'et_forward', _('Access Control'));
	forward.depends('auto_config_firewall', '1');
	forward.value('etfwlan', _('Allow traffic from EasyTier to LAN'));
	forward.value('etfwwan', _('Allow traffic from EasyTier to WAN'));
	forward.value('lanfwet', _('Allow traffic from LAN to EasyTier'));
	forward.value('wanfwet', _('Allow traffic from WAN to EasyTier'));
	var connectivityCheck = add(s, 'network', form.Flag, 'check', _('Connectivity Check'), _('Restart the EasyTier service (Core and Web) when every configured IPv4 target is unreachable.'));
	connectivityCheck.default = '0';
	var checkTargets = add(s, 'network', form.DynamicList, 'checkip', _('Check IPs'), _('IPv4 addresses checked while EasyTier Core is running.'));
	validateList(checkTargets, function(target) {
		var address = validation.parseIPv4(target);
		return address && address.join('.') === target;
	}, _('Use IPv4 without a mask or leading zeros.'));
	checkTargets.depends('check', '1');
	var checkInterval = add(s, 'network', form.Value, 'checktime', _('Interval Time (minutes)'), null, 'range(1,60)');
	checkInterval.default = '2';
	checkInterval.depends('check', '1');
}

function dnsmasqSnippet(value) {
	var domain = (value || 'et.net.').replace(/\.$/, '').toLowerCase();
	// 只给受信任的具体域生成示例。不得生成覆盖根域、整个顶级域或通配符的例外。
	if (!cliValidation.validZone(value || 'et.net.') || !domain.includes('.') || /^[\d.]+$/.test(domain))
		return _('Use a specific domain such as et.net. to preview dnsmasq settings.');
	return "list server '/" + domain + "/100.100.100.101'\nlist rebind_domain '" + domain + "'";
}

function addDns(s, features) {
	add(s, 'advanced', form.Flag, 'accept_dns', _('Accept DNS')).depends('etcmd', 'etcmd');
	var zone = add(s, 'advanced', form.Value, 'tld_dns_zone', _('Magic DNS Zone'), _('DNS zone used by Magic DNS. The default is et.net.'));
	zone.placeholder = 'et.net.';
	zone.depends('etcmd', 'etcmd');
	var active = { etcmd: 'etcmd', accept_dns: '1' };
	if (features.records) {
		var records = add(s, 'advanced', form.DynamicList, 'dns_records', _('Static DNS Records'),
			_('One record per entry, relative to the zone. Use @ for the zone itself. Examples include nas A 10.0.0.8, nas AAAA fd00::8 and files CNAME nas. Records stay on this device.'));
		records.placeholder = 'nas A 10.0.0.8';
		records.depends(active);
		validateList(records, cliValidation.validRecord, _('Enter NAME A IPv4, NAME AAAA IPv6 or NAME CNAME TARGET.'), function(entries) {
			return cliValidation.recordConflict(entries)
				? _('Remove duplicate records. A CNAME cannot share a name with another record.') : true;
		});
		zone.validate = function(sectionId, value) {
			if (s.formvalue(sectionId, 'accept_dns') !== '1')
				return true;
			var entries = records.formvalue(sectionId) || [];
			if (entries.length && value && !cliValidation.validZone(value))
				return _('Enter a domain such as et.net. for the static records.');
			return true;
		};
	}

	var preview = s.taboption('advanced', form.DummyValue, '_dnsmasq', _('dnsmasq Forwarding'),
		_('Optional. For a trusted zone only, add these lines to the intended dnsmasq section of /etc/config/dhcp and restart dnsmasq. EasyTier does not apply these lines.'));
	preview.depends(active);
	preview.cfgvalue = function(sectionId) { return dnsmasqSnippet(zone.cfgvalue(sectionId)); };
	zone.onchange = function(ev, sectionId) {
		var field = s.map.findElement('data-field', preview.cbid(sectionId));
		var output = field && field.querySelector('output');
		if (output)
			output.textContent = dnsmasqSnippet(zone.formvalue(sectionId));
	};
}

function addAdvanced(s, features, saved) {
	add(s, 'advanced', form.Flag, 'multi_thread', _('Enable Multithreading')).depends('etcmd', 'etcmd');
	add(s, 'advanced', form.Value, 'multi_thread_count', _('Number of Threads'), null, 'uinteger').depends('etcmd', 'etcmd');
	var compression = [['none', _('Default')], ['zstd', _('Zstandard')]];
	if (features.lzo || saved.comp === 'lzo')
		compression.push(['lzo', features.lzo ? 'LZO' : _('LZO (unavailable)')]);
	addValues(s, 'advanced', 'comp', _('Compression Algorithm'), null, compression, 'none').depends('etcmd', 'etcmd');
	if (features.fec) {
		add(s, 'advanced', form.Flag, 'enable_udp_fec', _('Enable UDP Forward Error Correction'),
			_('Adds recovery packets on lossy links. Both peers must support UDP FEC. Enabling it on one side uses extra bandwidth in both directions.')).depends('etcmd', 'etcmd');
		add(s, 'advanced', form.Flag, 'enable_udp_fec_kcp', _('Include KCP Proxy Traffic')).depends({ etcmd: 'etcmd', enable_udp_fec: '1' });
		add(s, 'advanced', form.Flag, 'enable_udp_fec_quic', _('Include QUIC Proxy Traffic')).depends({ etcmd: 'etcmd', enable_udp_fec: '1' });
	}
	[
		['smoltcp', _('Use Userspace TCP/IP Stack')], ['no_tun', _('No TUN Mode')],
		['disable_ipv6', _('Disable IPv6')], ['latency_first', _('Latency First')],
		['bind_device', _('Bind to Physical NIC')]
	].forEach(function(item) { add(s, 'advanced', form.Flag, item[0], item[1]).depends('etcmd', 'etcmd'); });
	add(s, 'advanced', form.Value, 'socket_mark', _('Socket Mark'), _('Linux SO_MARK for underlay sockets, used with policy routing.'), 'range(0,4294967295)').depends('etcmd', 'etcmd');
	addDns(s, features);
	var args = add(s, 'advanced', form.DynamicList, 'extra_args', _('Additional Arguments'), _('Each list entry is passed as one argument.'));
	args.depends('etcmd', 'etcmd');
	validateList(args, function(arg, sectionId) {
		if (!cliValidation.configArgument(arg))
			return true;
		var records = features.records && s.formvalue(sectionId, 'accept_dns') === '1' && s.formvalue(sectionId, 'dns_records');
		var forwards = features.comments && s.formvalue(sectionId, 'port_forward');
		return !(records && records.length) && !(forwards && forwards.some(function(item) { return item.includes(' #'); }));
	}, _('Static DNS records and port forwarding comments use a temporary configuration file. Remove conflicting configuration file, directory or environment parsing arguments.'));
}

return view.extend({
	load: async function() {
		var [, status] = await Promise.all([uci.load('easytier'), L.resolveDefault(easytier.read('status'), null)]);
		return status;
	},
	render: function(data) {
		var m = new form.Map('easytier', _('EasyTier Settings'),
			_('Configure EasyTier Core startup, network settings, and firewall integration.'));

		// 所有选项映射到同一个匿名 UCI 节，由 init 脚本按启动方式转换成 Core 参数。
		var s = m.section(form.TypedSection, 'easytier');
		s.anonymous = true;
		s.addremove = false;
		s.tab('general', _('General Settings'));
		s.tab('listeners', _('Connectivity'));
		s.tab('relay', _('Routing and Proxy'));
		s.tab('security', _('Security'));
		s.tab('network', _('System Integration'));
		s.tab('advanced', _('Advanced Settings'));

		var saved = uci.sections('easytier', 'easytier')[0] || {};
		var supports271 = settings.versionAtLeast(data, 'core', '2.7.1');
		var supports272 = settings.versionAtLeast(data, 'core', '2.7.2');
		var features = {
			stun6: settings.versionAtLeast(data, 'core', '2.7.0'),
			dhcp: supports271, lzo: supports271, fec: supports271, records: supports271,
			derp: supports272, comments: supports272
		};
		addGeneral(s, features, saved);
		addConnections(s, features);
		addRouting(s, features);
		addSecurity(s);
		addIntegration(s);
		addAdvanced(s, features, saved);
		settings.prepare(s, groups(features.derp));
		return m.render();
	}
});
