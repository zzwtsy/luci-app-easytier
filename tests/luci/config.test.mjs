import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isIPv6 } from 'node:net';
import { TextEncoder } from 'node:util';
import { loadModule } from '../lib/luci/loader.mjs';
import { createForm } from '../lib/luci/form.mjs';
import { uci } from '../lib/luci/uci.mjs';

// LuCI accepts leading zeroes and returns the parsed octets.
function parseIPv4(value) {
	if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) return null;
	const octets = value.split('.').map(Number);
	return octets.every(part => part <= 255) ? octets : null;
}

function parseIPv6(value) {
	if (!isIPv6(value)) return null;
	const words = s => s ? s.split(':').map(word => parseInt(word, 16)) : [];
	const [head, tail] = new URL('http://[' + value + ']').hostname.slice(1, -1).split('::').map(words);
	return tail ? [...head, ...Array(8 - head.length - tail.length).fill(0), ...tail] : head;
}

const installed = { core_version: 'easytier-core 2.7.2-2d5d1c9e-20261223', web_version: 'easytier-web 2.7.0' };

function corePage(status = installed, saved = {}) {
	const state = createForm();
	const page = loadModule('view/easytier/config', {
		form: state.form, E: state.E, window: { URL, TextEncoder },
		uci: {
			...uci,
			load(pkg) { assert.equal(pkg, 'easytier'); return uci.load(pkg); },
			sections(pkg, type) { return [{ ...uci.sections(pkg, type)[0], ...saved }]; }
		},
		'easytier.common': {
			async read(action) {
				assert.equal(action, 'status');
				if (!status) throw new Error('status unavailable');
				return status;
			}
		},
		validation: { parseIPv4, parseIPv6 },
		L: { url: path => path, resource: path => path, resolveDefault: (p, fallback) => p.catch(() => fallback) }
	});
	page.render(status);
	return { ...state, page };
}

const { fields, form } = corePage();

test('connectivity checks use the same IPv4 targets as the watchdog', () => {
	const { checkip } = corePage().fields;
	const cases = readFileSync(new URL('../fixtures/watchdog-targets.txt', import.meta.url), 'utf8');
	assert.equal(checkip.validate('main', ''), true);
	for (const line of cases.trim().split('\n')) {
		const [rule, target] = line.split(' ');
		for (const value of [target, ['10.0.0.1', target]])
			assert.equal(checkip.validate('main', value) === true, rule === 'accept', line);
	}
});

test('saving checks both stored targets and the pending DynamicList input', () => {
	const { checkip } = corePage().fields;
	const input = { value: '' };
	checkip.map = { findElement: () => ({ querySelector: () => input }) };
	checkip.saved = ['10.0.0.01'];
	assert.equal(checkip.isValid('main'), false);
	checkip.saved = ['10.0.0.1'];
	input.value = '10.0.0.2/24';
	assert.equal(checkip.isValid('main'), false);
	input.value = '10.0.0.2';
	assert.equal(checkip.isValid('main'), true);
});

test('Core loads the EasyTier package and masks the network credentials', async () => {
	const { page, section, fields } = corePage();
	assert.deepEqual(await page.load(), installed);
	assert.equal(section.map.config, 'easytier');
	assert.equal(section.anonymous, true);
	assert.equal(section.addremove, false);
	assert.equal(fields.network_name.password, true);
	assert.equal(fields.network_secret.password, true);
});

test('each Core version exposes only its CLI options independently of the Web version', async () => {
	for (const [version, stun, dhcp, derp] of [
		[null, false, false, false], ['unknown', false, false, false], ['2.6.9', false, false, false],
		['2.7.0', true, false, false], ['2.7.1', true, true, false], ['2.7.2', true, true, true]
	]) {
		const status = version && { core_version: version, web_version: '2.7.2' };
		const { fields, page } = corePage(status);
		assert.equal(await page.load(), status);
		assert.equal(!!fields.stun_servers_v6, stun);
		for (const key of ['dhcp_cidr', 'dhcpv6', 'dhcpv6_cidr', 'enable_udp_fec', 'enable_udp_fec_kcp', 'enable_udp_fec_quic', 'dns_records'])
			assert.equal(!!fields[key], dhcp, key);
		assert.equal(fields.comp.choices.includes('lzo'), dhcp);
		for (const key of ['derp_enabled', 'derp_peers', 'derp_map'])
			assert.equal(!!fields[key], derp, key);
		assert.equal(!!fields._core_features, !derp);
		assert.equal(fields.ip_dhcp.type, form.Flag);
	}
	const { fields: previous, section, groups } = corePage(null, { derp_enabled: '1', comp: 'lzo' });
	await section.render();
	assert.equal(groups.derp_enabled.tag, 'div', 'show recovery without expanding a collapsed section');
	assert.equal(previous.derp_enabled.type, form.Flag, 'allow disabling DERP after downgrade');
	assert.equal(previous.derp_peers, undefined);
	assert.equal(previous.derp_map, undefined);
	assert.equal(previous.comp.choices.includes('lzo'), true, 'do not overwrite the saved compression');
});

test('DHCP accepts only network addresses and rejects conflicting static addresses', () => {
	const { dhcp_cidr: v4, dhcpv6_cidr: v6, ipaddr, ip6addr } = corePage().fields;
	for (const addr of ['', '0.0.0.0/0', '10.1.0.0/16', '10.0.1.128/25', '192.0.2.4/30'])
		assert.equal(v4.validate('main', addr), true, addr);
	for (const addr of ['10.0.0.0', '10.0.0.1/24', '10.0.1.128/23', '10.0.0.0/31', '10.2.01.0/24', '256.0.0.0/8', 'fd00::/64'])
		assert.match(v4.validate('main', addr), /IPv4/, addr);
	for (const addr of ['', 'fc00::/7', 'fd12:3456:789a::/64', '2000::/3', '2001:db8::/48', 'fd00::4/126'])
		assert.equal(v6.validate('main', addr), true, addr);
	for (const addr of ['::/0', 'fe80::/64', 'fc00::/6', 'fd00::/7', '2001:db8::1/64', 'fd00::/127', 'fd00::', '10.0.0.0/8'])
		assert.match(v6.validate('main', addr), /IPv6/, addr);
	ipaddr.input = '10.1.0.2';
	ip6addr.input = 'fd00::1';
	assert.equal(v4.validate('main', ''), true, 'preserve older -d without a custom subnet');
	assert.match(v4.validate('main', '10.1.0.0/16'), /static IPv4/);
	assert.match(v6.validate('main', ''), /static IPv6/);
});

test('DERP enforces network identity only when enabled and counts UTF-8 bytes', () => {
	const { derp_enabled, network_name: name, network_secret: secret } = corePage().fields;
	assert.equal(name.validate('main', 'default'), true);
	assert.equal(secret.validate('main', ''), true);
	derp_enabled.input = '1';
	for (const value of ['', ' ab ', 'DeFaUlT', 'EasyTier', 'mesh', 'network', 'TEST', 'vpn', '网'.repeat(65)])
		assert.match(name.validate('main', value), /3 to 64/, value);
	assert.equal(name.validate('main', '家庭网'), true);
	for (const value of ['', 'x'.repeat(16), 'X'.repeat(16), '1'.repeat(16), 'x'.repeat(14) + '1', '中'.repeat(6)])
		assert.match(secret.validate('main', value), /16 UTF-8 bytes/);
	for (const value of ['中'.repeat(5) + '1', 'x'.repeat(15) + 'X', 'x'.repeat(15) + '!'])
		assert.equal(secret.validate('main', value), true);
});

test('DERP accepts nodes, a map or both and reports conflicting CLI arguments', () => {
	const { derp_map: map, derp_peers: peers, disable_encryption, extra_args } = corePage().fields;
	const relay = 'derp://relay.example.org:443';
	assert.equal(peers.validate('main', [relay, 'derp://[fd00::1]', 'derp://relay']), true);
	for (const value of ['derp://', 'tcp://relay:443', 'derp://user@relay', 'derp://relay:0', 'derp://relay/path'])
		assert.match(peers.validate('main', [relay, value]), /derp:\/\//, value);
	assert.match(map.validate('main', ''), /Add a DERP node/);
	for (const value of ['https://example.org/map?data=1', 'http://[fd00::1]:1234', '/etc/easytier/map file.json'])
		assert.equal(map.validate('main', value), true, value);
	peers.input = [relay];
	assert.equal(map.validate('main', ''), true);
	assert.equal(map.validate('main', '/etc/easytier/derp.json'), true);
	for (const value of ['derp.json', 'file:///tmp/map', 'https://host:0', 'https://user:p@host/map', 'https://host/#x', 'http://bad host/'])
		assert.match(map.validate('main', value), /JSON file/, value);
	disable_encryption.input = '1';
	assert.match(map.validate('main', ''), /encryption/);
	disable_encryption.input = '0';
	for (const args of [['--credential', 'abc'], ['--credential=abc'], ['--secure-mode', 'false'], ['--secure-mode=false'],
		['-u'], ['--disable-encryption'], ['--disable-encryption=true'], ['--enable-encryption', 'false']]) {
		extra_args.input = args;
		assert.match(map.validate('main', ''), /Additional Arguments/);
	}
	extra_args.input = ['--secure-mode=true', '--disable-encryption', 'false'];
	assert.equal(map.validate('main', ''), true);
});

test('IPv6 STUN checks every host and port including the uncommitted entry', () => {
	const { stun_servers_v6: stun } = corePage().fields;
	const input = { value: 'stun.example.org:3478' };
	stun.map = { findElement: () => ({ querySelector: () => input }) };
	stun.saved = ['[2001:db8::1]:3478'];
	assert.equal(stun.isValid('main'), true);
	input.value = 'stun.example.org';
	assert.equal(stun.isValid('main'), false);
	input.value = '';
	stun.saved.push('2001:db8::1:3478');
	assert.equal(stun.isValid('main'), false);
});

test('Magic DNS validates relative owners, typed targets and conflicts only while enabled', () => {
	const { accept_dns, dns_records: records, tld_dns_zone: zone } = corePage().fields;
	const valid = ['@ A 192.0.2.1', 'nas  A 10.0.0.8', 'nas AAAA fd00::8', 'files CNAME nas',
		'db.home CNAME backend.example.org.', '_alias CNAME @'];
	assert.equal(records.validate('main', valid), true);
	for (const bad of ['x A 10.0.0.08', 'name A ::1', 'x AAAA 192.0.2.3', 'x AAAA bad', 'x TXT text',
		'x CNAME a..b', 'x CNAME name:53', 'x CNAME host extra', 'bad. A 192.0.2.1', 'x A 192.0.2.1\n[flags]',
		'host CNAME -a', '"" A 192.0.2.3', 'x'.repeat(64) + ' A 192.0.2.3'])
		assert.match(records.validate('main', [valid[0], bad]), /NAME/, bad);
	records.input = valid;
	accept_dns.input = '1';
	assert.equal(zone.validate('main', ''), true);
	assert.equal(zone.validate('main', 'lab.example.'), true);
	for (const bad of ['.', 'example..org', 'bad domain', '#comment', 'a/b', 'a/_b', 'bad\n[flags]'])
		assert.match(zone.validate('main', bad), /domain/, bad);
	for (const conflict of ['NAS A 10.0.0.8', 'NAS AAAA fd00:0:0:0:0:0:0:8', 'Nas CNAME other', 'files A 10.0.0.8']) {
		records.input = [...valid, conflict];
		assert.match(records.validate('main', records.input), /CNAME/, conflict);
	}
	accept_dns.input = '0';
	assert.equal(zone.validate('main', ''), true);
	assert.equal(active('dns_records', { accept_dns: '0' }), false);
	assert.deepEqual(save({ accept_dns: '1', dns_records: valid }, { accept_dns: '0' }).dns_records, valid);
});

test('dnsmasq UCI preview uses the current zone, excludes unsafe input and never writes settings', () => {
	const { fields, section } = corePage();
	const { tld_dns_zone: zone, _dnsmasq: preview } = fields;
	assert.equal(preview.type, form.DummyValue);
	assert.equal(preview.cfgvalue('main'), "list server '/et.net/100.100.100.101'\nlist rebind_domain 'et.net'");
	const output = {};
	section.map.findElement = (attr, id) => {
		assert.equal(id, '_dnsmasq');
		return { querySelector: () => output };
	};
	zone.input = 'Home.Example.';
	zone.onchange(null, 'main');
	assert.equal(output.textContent, "list server '/home.example/100.100.100.101'\nlist rebind_domain 'home.example'");
	for (const bad of ['.', 'com', '192.0.2.1', '*.example.org', 'my.test/other', 'x.org..', "test.invalid'\nlist server 'x"]) {
		zone.input = bad;
		zone.onchange(null, 'main');
		assert.doesNotMatch(output.textContent, /list server/, bad);
	}
	assert.equal(active('_dnsmasq', { accept_dns: '1', etcmd: 'config' }), false);
	assert.equal(save({}, { accept_dns: '1' })._dnsmasq, undefined);
});

test('port forwarding accepts original URLs and checks annotated IPv4 and IPv6 rules', () => {
	const { port_forward: forward } = corePage().fields;
	const legacy = 'tcp://127.0.0.1:8080/10.0.0.8:80';
	for (const rule of [legacy, legacy + ' # NAS', legacy + '   #文件 "test" #1', 'udp://[::1]:53/[fd00::1]:65535 # DNS'])
		assert.equal(forward.validate('main', rule), true, rule);
	for (const rule of [legacy + ' # ', legacy + ' # NAS\nbad', 'ftp://127.0.0.1:8080/10.0.0.8:80 # test',
		'tcp://host:1234/10.0.0.8:80 # test', 'udp://[::1]:0/[fd00::1]:53 # DNS', 'tcp://127.0.0.1:8080/10.0.0.8:65536 # test'])
		assert.match(forward.validate('main', [legacy, rule]), /IP:PORT/, rule);
});

test('only active static records or supported comments reserve the Core configuration file', () => {
	for (const version of ['2.7.1', '2.7.2']) {
		const { extra_args: args, port_forward, accept_dns, dns_records } = corePage({ core_version: version }).fields;
		const legacy = 'tcp://127.0.0.1:8080/10.0.0.8:80';
		port_forward.input = [legacy];
		dns_records.input = ['nas A 10.0.0.8'];
		assert.equal(args.validate('main', '-c'), true);
		accept_dns.input = '1';
		for (const arg of ['-c', '-c/config', '--config-dir', '--config-file=/tmp/other', '--disable-env-parsing=false'])
			assert.match(args.validate('main', [arg]), /temporary/, arg);
		assert.equal(args.validate('main', ['--disable-env-parsing', '--mtu', '1380']), true);
		accept_dns.input = '0';
		port_forward.input = [legacy + ' # NAS'];
		assert.equal(args.validate('main', '-c') === true, version === '2.7.1');
	}
});

test('Core choices and defaults retain the UCI values used by the service and firewall', () => {
	assert.deepEqual(fields.etcmd.choices, ['etcmd', 'config', 'web']);
	assert.deepEqual(fields.log.choices, ['off', 'error', 'warn', 'info', 'debug', 'trace']);
	assert.deepEqual(fields.default_protocol.choices, ['-', 'tcp', 'udp', 'ws', 'wss']);
	assert.deepEqual(fields.listenermode.choices, ['ON', 'OFF']);
	assert.deepEqual(fields.encryption_algorithm.choices, ['xor', 'chacha20', 'aes-gcm', 'aes-256-gcm',
		'openssl-aes-gcm', 'openssl-chacha20', 'openssl-aes-256-gcm']);
	assert.deepEqual(fields.et_forward.choices, ['etfwlan', 'etfwwan', 'lanfwet', 'wanfwet']);
	assert.deepEqual(fields.comp.choices, ['none', 'zstd', 'lzo']);
	for (const [name, value] of Object.entries({
		etcmd: 'etcmd', log: 'off', default_protocol: '-', listenermode: 'ON',
		encryption_algorithm: 'aes-gcm', comp: 'none', checktime: '2'
	}))
		assert.equal(fields[name].default, value, name);
	assert.equal(fields.checktime.datatype, 'range(1,60)');
});

test('Core renders the shared settings hooks and groups related controls in the same pane', async () => {
	const { section, groups } = corePage();
	const root = await section.render();
	assert.ok(root.classList.contains('et-settings'));
	assert.equal(root.children[0].attrs.href, 'easytier/easytier.css');
	assert.equal(groups.enabled.tag, 'div');
	assert.equal(groups.vpn_portal.tag, 'details');
	assert.equal(groups.vpn_portal.children[0].children, 'WireGuard VPN Portal');
	assert.deepEqual(Array.from(groups.vpn_portal.children.slice(1), field => field.dataset.name),
		['vpn_portal', 'vpn_portal_private_key', 'vpn_portal_clients']);
	assert.equal(groups.auto_config_firewall.tag, 'div');
	assert.equal(groups.extra_args.tag, 'details');
});

test('VPN portal accepts IP literals and valid ports, and requires a private key only when active', () => {
	const { vpn_portal: portal, vpn_portal_private_key: key } = corePage().fields;
	assert.equal(portal.validate('main', ''), true);
	assert.equal(key.validate('main', ''), true);
	portal.input = 'wg://0.0.0.0:51820';
	assert.match(portal.validate('main', portal.input), /private key is required/);
	assert.match(key.validate('main', ''), /private key is required/);
	assert.equal(key.password, true);
	key.input = Buffer.alloc(32, 42).toString('base64');
	assert.equal(key.validate('main', key.input), true);
	for (const invalid of ['invalid', 'A'.repeat(42) + 'B=', Buffer.alloc(31).toString('base64')])
		assert.match(key.validate('main', invalid), /32-byte/);
	for (const value of [portal.input, 'wg://[fd00::1]:1', 'wg://192.0.2.1:65535'])
		assert.equal(portal.validate('main', value), true, value);
	for (const value of ['wg://router:1', 'wg://999.0.0.0:1', 'wg://[bad]:1', 'wg://::1:1', 'wg://0.0.0.0:0',
		'wg://0.0.0.0:65536', 'wg://0.0.0.0:1/24', 'tcp://0.0.0.0:1'])
		assert.match(portal.validate('main', value), /IP:PORT/, value);
});

test('VPN clients validate every name, IPv4 address and prefix in a dynamic list', () => {
	const clients = fields.vpn_portal_clients;
	const valid = 'pc-1=192.0.2.1/32';
	assert.equal(clients.validate('main', valid), true);
	assert.equal(clients.validate('main', [valid, 'tablet=198.51.100.1/0']), true);
	for (const invalid of ['pc=192.0.2.1/33', 'pc=256.0.0.1/8', '-pc=192.0.2.1/24', '192.0.2.1/24', 'pc=::1/64'])
		assert.match(clients.validate('main', [valid, invalid]), /NAME=IPv4/, invalid);
});

function active(name, values) {
	const { dependencies } = fields[name];
	return !dependencies.length || dependencies.some(group =>
		Object.entries(group).every(([key, value]) => {
			const actual = values[key] ?? fields[key].default;
			return typeof value?.test === 'function' ? value.test(actual ?? '') : actual === value;
		}));
}

// Model LuCI AbstractValue.parse() and Flag.parse() for hidden, empty and default values.
function save(saved, edits) {
	const values = { ...saved, ...edits };
	const next = { ...saved };
	for (const [name, field] of Object.entries(fields)) {
		if (field.type === form.DummyValue)
			continue;
		if (!active(name, values)) {
			if (!field.retain)
				delete next[name];
			continue;
		}
		const value = values[name] ?? field.default;
		const empty = field.type === form.Flag ? value === field.default : value == null || value === '';
		if (field.rmempty && empty)
			delete next[name];
		else
			next[name] = value;
	}
	return next;
}

test('all Core settings are grouped by task with only relevant tabs available per mode', () => {
	assert.equal(Object.values(fields).filter(f => f.type !== form.DummyValue).length, 95);
	const visibleTabs = etcmd => new Set(Object.entries(fields).filter(([name]) => active(name, { etcmd })).map(([, f]) => f.tab));
	assert.deepEqual(visibleTabs('etcmd'), new Set(['general', 'listeners', 'relay', 'security', 'network', 'advanced']));
	for (const mode of ['config', 'web'])
		assert.deepEqual(visibleTabs(mode), new Set(['general', 'network']));
	for (const [key, tab] of Object.entries({
		stun_servers: 'listeners', disable_tcp: 'listeners', proxy_network: 'relay', vpn_portal: 'security',
		tunname: 'network', mtu: 'network', check: 'network', multi_thread: 'advanced', extra_args: 'advanced'
	}))
		assert.equal(fields[key].tab, tab, key);
	for (const [name, mode] of [['_config_file', 'config'], ['_machine_id', 'web']]) {
		assert.match(fields[name].href, /^admin\/vpn\/easytier\/toml/);
		for (const etcmd of ['etcmd', 'config', 'web'])
			assert.equal(active(name, { etcmd }), etcmd === mode);
	}
});

test('switching modes or disabling features retains dependent CLI options', () => {
	const cli = {
		ip_dhcp: '1', dhcp_cidr: '10.0.0.0/24', dhcpv6: '1', dhcpv6_cidr: 'fd00::/64',
		derp_enabled: '1', derp_peers: ['derp://relay:443'], derp_map: '/etc/easytier/map.json',
		enable_udp_fec: '1', enable_udp_fec_kcp: '1', enable_udp_fec_quic: '1',
		comp: 'lzo', stun_servers_v6: ['[2001:db8::1]:3478']
	};
	const disabled = { ip_dhcp: '0', dhcpv6: '0', derp_enabled: '0', enable_udp_fec: '0' };
	for (const edits of [disabled, { etcmd: 'web' }, { etcmd: 'config' }]) {
		const next = save(cli, edits);
		for (const [key, value] of Object.entries(cli)) {
			if (edits === disabled && (key in disabled || ['comp', 'stun_servers_v6'].includes(key))) continue;
			assert.equal(active(key, cli), true, key);
			assert.equal(active(key, next), false, key);
			assert.deepEqual(next[key], value, key);
		}
	}
});

test('inactive firewall, static netmask and VPN fields retain their saved settings', () => {
	const cli = {
		ipaddr: '10.1.1.1', interface_netmask: '255.255.0.0', et_forward: ['lanfwet', 'etfwlan'],
		vpn_portal: 'wg://0.0.0.0:51820', vpn_portal_clients: ['laptop=10.14.14.1/24'], vpn_portal_private_key: 'saved'
	};
	const disabled = save(cli, { auto_config_interface: '0', auto_config_firewall: '0', vpn_portal: '' });
	for (const key of ['interface_netmask', 'et_forward', 'vpn_portal_clients', 'vpn_portal_private_key']) {
		assert.equal(active(key, cli), true, key);
		assert.equal(active(key, disabled), false, key);
		assert.deepEqual(disabled[key], cli[key], key);
	}
	assert.equal(active('interface_netmask', {}), false);
	assert.equal(active('interface_netmask', { ...cli, etcmd: 'config' }), false);
	assert.equal(active('et_forward', { auto_config_interface: '0' }), true);
	assert.equal(active('exit_nodes', { exit_node: '0' }), true);
	assert.equal(active('tld_dns_zone', { accept_dns: '0' }), true);
});

test('network management flags persist explicit off and on values across saves', () => {
	const defaults = save({}, {});
	assert.equal(defaults.auto_config_interface, '1');
	assert.equal(defaults.auto_config_firewall, '1');
	assert.equal(defaults.allow_router_input, '0');
	const manualInterface = save(defaults, { auto_config_interface: '0' });
	assert.equal(manualInterface.auto_config_interface, '0');
	assert.equal(manualInterface.auto_config_firewall, '1');
	const disabled = save(manualInterface, { auto_config_firewall: '0' });
	const reloaded = save(disabled, {});
	assert.equal(reloaded.auto_config_interface, '0');
	assert.equal(reloaded.auto_config_firewall, '0');
	assert.equal(reloaded.allow_router_input, '0');
	const restored = save(reloaded, { auto_config_interface: '1', auto_config_firewall: '1' });
	assert.equal(restored.auto_config_interface, '1');
	assert.equal(restored.auto_config_firewall, '1');
	assert.equal(restored.allow_router_input, '0');
});

test('firewall management retains an explicit router access decision while hidden', () => {
	const allowed = save({}, { allow_router_input: '1' });
	const manual = save(allowed, { auto_config_firewall: '0' });
	assert.equal(active('allow_router_input', manual), false);
	const restored = save(manual, { auto_config_firewall: '1' });
	assert.equal(active('allow_router_input', restored), true);
	assert.equal(restored.allow_router_input, '1');
	assert.equal(save(restored, { allow_router_input: '0' }).allow_router_input, '0');
});

test('switching startup methods preserves saved credentials, lists and flags', () => {
	const cli = {
		network_name: 'mesh', network_secret: 'secret', peeradd: ['tcp://router:11010', 'udp://peer:11010'],
		ipaddr: '10.0.0.1', tunname: 'tun42', relay_network: '1', whitelist: ['mesh'],
		private_mode: '1', mtu: '1320', desvice_name: 'router'
	};
	const saved = save({}, cli);
	const toml = save(saved, { etcmd: 'config' });
	const web = save(toml, { etcmd: 'web', web_config: 'my-account' });
	const restored = save(web, { etcmd: 'etcmd' });
	for (const [key, value] of Object.entries(cli)) {
		assert.deepEqual(toml[key], value, key);
		assert.deepEqual(restored[key], value, key);
	}
	assert.equal(restored.web_config, 'my-account');
	assert.equal(active('desvice_name', saved), true);
	assert.equal(active('desvice_name', toml), false);
	assert.equal(active('desvice_name', web), true);
	assert.equal(save(restored, { network_secret: '' }).network_secret, undefined);
});

test('disabling listeners hides ports and mapped addresses without discarding them', () => {
	const listeners = {
		tcp_port: '11010', udp_port: '11011', ws_port: '11012', wss_port: '11013',
		wg_port: '11014', quic_port: '11015', mapped_listeners: ['tcp://router:11010']
	};
	const disabled = save(save({}, listeners), { listenermode: 'OFF' });
	const restored = save(disabled, { listenermode: 'ON' });
	for (const [key, value] of Object.entries(listeners)) {
		assert.equal(active(key, disabled), false, key);
		assert.equal(active(key, restored), true, key);
		assert.deepEqual(restored[key], value, key);
	}
});
