import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { isIPv6 } from 'node:net';
import { loadModule } from '../lib/luci/loader.mjs';
import { createForm } from '../lib/luci/form.mjs';
import { uci } from '../lib/luci/uci.mjs';

// LuCI accepts leading zeroes and returns the parsed octets.
function parseIPv4(value) {
	if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value)) return null;
	const octets = value.split('.').map(Number);
	return octets.every(part => part <= 255) ? octets : null;
}

function corePage() {
	const state = createForm();
	const page = loadModule('view/easytier/config', {
		form: state.form, E: state.E, uci,
		validation: { parseIPv4, parseIPv6: isIPv6 },
		L: { url: path => path, resource: path => path }
	});
	page.render();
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
	assert.deepEqual(await page.load(), ['easytier']);
	assert.equal(section.map.config, 'easytier');
	assert.equal(section.anonymous, true);
	assert.equal(section.addremove, false);
	assert.equal(fields.network_name.password, true);
	assert.equal(fields.network_secret.password, true);
});

test('Core choices and defaults retain the UCI values used by the service and firewall', () => {
	assert.deepEqual(fields.etcmd.choices, ['etcmd', 'config', 'web']);
	assert.deepEqual(fields.log.choices, ['off', 'error', 'warn', 'info', 'debug', 'trace']);
	assert.deepEqual(fields.default_protocol.choices, ['-', 'tcp', 'udp', 'ws', 'wss']);
	assert.deepEqual(fields.listenermode.choices, ['ON', 'OFF']);
	assert.deepEqual(fields.encryption_algorithm.choices, ['xor', 'chacha20', 'aes-gcm', 'aes-256-gcm',
		'openssl-aes-gcm', 'openssl-chacha20', 'openssl-aes-256-gcm']);
	assert.deepEqual(fields.et_forward.choices, ['etfwlan', 'etfwwan', 'lanfwet', 'wanfwet']);
	assert.deepEqual(fields.comp.choices, ['none', 'zstd']);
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

test('all 84 Core settings are grouped by task with only relevant tabs available per mode', () => {
	assert.equal(Object.values(fields).filter(f => f.type !== form.DummyValue).length, 84);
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
