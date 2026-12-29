// Real LuCI classes and Bootstrap assets, with in-memory substitutes for rpcd and UCI.
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { acl, menu } from '../lib/luci/menu.mjs';

const luci = resolve(process.env.LUCI_ROOT || '../openwrt/feeds/luci');
const base = luci + '/modules/luci-base';
const resources = base + '/htdocs/luci-static/resources';
const bootstrap = luci + '/themes/luci-theme-bootstrap/htdocs/luci-static';
const app = 'luci-app-easytier';
const local = app + '/htdocs/luci-static/resources';
const read = path => readFileSync(path, 'utf8');
const root = 'admin/vpn/easytier';
const allowed = item => item.depends.acl.length > 0 && item.depends.acl.every(group => Object.hasOwn(acl, group));
export const tabs = Object.fromEntries(Object.entries(menu)
	.filter(([key, item]) => key.startsWith(root + '/') && item.action.type === 'view')
	.map(([key, item]) => [key.slice(root.length + 1), { ...item, satisfied: allowed(menu[root]) && allowed(item) }]));

const modules = { 'menu-bootstrap': read(bootstrap + '/resources/menu-bootstrap.js') };
for (const name of ['validation', 'ui', 'form'])
	modules[name] = read(resources + '/' + name + '.js');
for (const dir of ['easytier', 'view/easytier']) {
	for (const file of readdirSync(local + '/' + dir).filter(f => f.endsWith('.js')))
		modules[dir + '/' + file.slice(0, -3)] = read(local + '/' + dir + '/' + file);
}

const zh = {};
for (const path of [base + '/po/zh_Hans/base.po', app + '/po/zh_Hans/easytier.po']) {
	const decode = value => value.trim().split('\n').map(line => JSON.parse(line)).join('');
	for (const [, key, value] of read(path).matchAll(/^msgid ((?:"[^\n]*"\n)+)msgstr ((?:"[^\n]*"\n)+)/gm)) {
		if (decode(key) && decode(value))
			zh[decode(key)] = decode(value);
	}
}

const peers = [
	['OpenWrt', 'Local', '-', '-', '-', '-', '-'],
	['Home-NAS', 'p2p', '3.21', '0.0%', 'udp', '592.4 MB', '84.6 MB'],
	['Office-PC', 'p2p', '16.48', '0.0%', 'udp,udp6', '102.8 MB', '12.3 MB'],
	['Travel-Router', 'Relay', '45.70', '0.2%', '-', '24.1 MB', '7.2 MB']
].map(([hostname, cost, lat_ms, loss_rate, tunnel_proto, rx_bytes, tx_bytes], i) => ({
	hostname, ipv4: '10.12.0.' + (i + 1), cost, lat_ms, loss_rate, tunnel_proto, rx_bytes, tx_bytes,
	cidr: '10.12.0.' + (i + 1) + '/24', nat_type: 'PortRestricted', id: 2300100 + i, version: '2.7.0'
}));

// This function runs in Chromium. Only the supplied fixture data crosses the boundary.
async function mount({ modules, translations, root, tabs, peers, toml, route }) {
	window.TR = Object.fromEntries(Object.entries(translations).map(([k, v]) => [window.sfh(window.trimws(k)), v]));
	const L = window.L = Object.create(window.LuCI.prototype);
	const dispatchpath = [...root.split('/'), route];
	document.body.dataset.page = dispatchpath.join('-');
	Object.assign(L.env, {
		nodespec: { ...tabs[route], readonly: false }, scriptname: '/cgi-bin/luci',
		requestpath: dispatchpath, dispatchpath, media: '', resource: '/resources',
		dispatcher: '/cgi-bin/luci', sessionid: 'fixture', base_url: 'local'
	});

	const device = {
		core_enabled: true, core_installed: true, core_running: true, core_version: 'easytier-core 2.7.2',
		web_enabled: true, web_installed: true, web_running: true, web_version: 'easytier-web 2.7.2',
		etcmd: 'etcmd', core_memory: '32.7 MiB', web_memory: '14.6 MiB', interface: 'tun0',
		easytierbin: '/usr/bin/easytier-core', webbin: '/usr/bin/easytier-web', web_db_path: ''
	};
	const values = window.fixture = {
		'.name': 'main', '.type': 'easytier', enabled: '1', etcmd: device.etcmd, log: 'info',
		easytierbin: device.easytierbin, webbin: device.webbin, network_name: 'home-lab',
		network_secret: 'demo-only-value', ip_dhcp: '0', ipaddr: '10.12.0.1', desvice_name: 'OpenWrt',
		check: '0', checkip: ['10.0.0.01'],
		peeradd: ['tcp://peer.example.org:11010'], auto_config_interface: '1', auto_config_firewall: '1',
		interface_netmask: '255.255.255.0', web_enabled: '1', web_protocol: 'udp', web_html_addr: '192.168.1.1',
		web_api_addr: '192.168.1.1', web_html_port: '11212', web_port: '22020', web_api_port: '11211'
	};
	const netinfo = {
		interface: 'tun0', available: true, rx_bytes: '754282939', tx_bytes: '109108472',
		mtu: '1380', addresses: 'tun0 inet 10.12.0.1/24 scope global tun0'
	};
	function section(config, sid) {
		if (config !== 'easytier' || sid !== values['.name'])
			throw new Error('Unexpected UCI section ' + config + '.' + sid);
		return values;
	}
	const env = {
		rpc: { declare: () => async () => true }, poll: { add() {}, remove() {} },
		session: { getLocalData() { return null; }, setLocalData() {} },
		uci: {
			loadPackage: async () => true,
			async load(config) {
				if (!['luci', 'easytier'].includes(config))
					throw new Error('Unexpected UCI package ' + config);
				return [config];
			},
			sections: (config, type) => config === 'easytier' && type === values['.type'] ? [values] : [],
			changes: async () => ({}),
			get(c, s, opt) {
				if (c === 'luci') return null;
				const data = section(c, s);
				return opt ? data[opt] : data;
			},
			set(c, s, opt, value) { section(c, s)[opt] = value; },
			unset(c, s, opt) { delete section(c, s)[opt]; },
			save: async () => {}
		},
		fs: {
			read: async name => name.endsWith('config.toml') ? toml : 'router01',
			exec: async (path, [action, source]) => {
				const result = action === 'status' ? device : action === 'netinfo' ? netinfo :
					source === 'peer' ? { success: true, output: JSON.stringify(peers) } : null;
				if (!result)
					throw new Error('Unexpected operation ' + action);
				return { code: 0, stdout: JSON.stringify(result) };
			}
		}
	};
	const load = L.require;
	const request = await load.call(L, 'request');
	request.get = async url => {
		const key = url.slice('local/'.length).split('.js')[0];
		if (!Object.hasOwn(modules, key))
			throw new Error('Unexpected module URL ' + url);
		return { url, ok: true, text: () => modules[key] };
	};
	window.LuCI.prototype.require = async (name, from) => env[name] || load.call(L, name, from);
	const ui = await L.require('ui');
	ui.changes.init = () => Promise.resolve();
	ui.menu.load = () => new Promise(() => {});
	const nav = await L.require('menu-bootstrap');
	nav.renderTabMenu({ children: tabs }, root);
	L.loaded = true;
	window.view = await L.require('view.' + tabs[route].action.path.replaceAll('/', '.'));
}

export async function openView(page, route, language) {
	if (!tabs[route]?.satisfied)
		throw new Error('Missing menu entry or ACL for ' + route);
	const url = 'https://luci.test/' + root + '/' + route;
	const html = `<!doctype html><html lang="${language}" data-darkmode="true"><meta charset="utf-8">
		<meta name="viewport" content="width=device-width, initial-scale=1"><title>EasyTier · LuCI</title>
		<body class="lang_${language.toLowerCase()}"><div style="padding:15px 19px 0">
		<div id="maincontent" class="container"><div id="tabmenu"></div><div id="view"></div></div></div></body></html>`;
	await page.route('**/*', request => {
		const target = request.request().url();
		if (target === url)
			return request.fulfill({ contentType: 'text/html', body: html });
		if (target === 'https://luci.test/resources/easytier/easytier.css')
			return request.fulfill({ path: local + '/easytier/easytier.css' });
		return request.abort();
	});
	await page.goto(url);
	for (const file of ['cascade', 'mobile'])
		await page.addStyleTag({ path: bootstrap + '/bootstrap/' + file + '.css' });
	for (const file of ['cbi', 'luci'])
		await page.addScriptTag({ path: resources + '/' + file + '.js' });
	const translations = language === 'zh-CN' ? zh : {};
	await page.evaluate(mount, { modules, translations, root, tabs, peers, toml: read('tests/fixtures/config.toml'), route });
	await page.locator('#view h2').first().waitFor();
	await page.waitForFunction(() => !!document.querySelector('#view link[rel="stylesheet"]')?.sheet);
	const title = tabs[route].title;
	return { url, title: translations[title] || title };
}
