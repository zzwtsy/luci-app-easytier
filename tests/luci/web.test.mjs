import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from '../lib/luci/loader.mjs';
import { createForm } from '../lib/luci/form.mjs';
import { uci } from '../lib/luci/uci.mjs';

const custom = '/var/lib/easytier/router.db';

function webPage(saved = custom, status = { web_version: 'easytier-web 2.7.2' }) {
	const { form, fields, tabs, section, E } = createForm();
	const button = { classList: { contains: () => false } };
	const output = {};
	const state = {
		fields, tabs, section, location: { hostname: 'router.lan' },
		input: saved, device: saved, running: false, confirm: true,
		loads: [], reads: 0, prompts: [], actions: [], messages: []
	};
	const page = state.page = loadModule('view/easytier/web', {
		form, E, L: { resource: path => path, resolveDefault: (p, fallback) => p.catch(() => fallback) },
		uci: {
			...uci,
			load(pkg) { state.loads.push(pkg); return uci.load(pkg); },
			changes: async () => ({ easytier: state.changes })
		},
		ui: { addNotification(title, content) {
			assert.ok(Array.isArray(content.children), 'notification messages must be text children');
			state.messages.push(content.children[0]);
		} },
		window: { URL, location: state.location, confirm: message => {
			state.prompts.push(message);
			state.onConfirm?.();
			return state.confirm;
		} },
		'easytier.common': {
			async read(action) {
				assert.equal(action, 'status');
				state.reads++;
				if (state.failure)
					throw new Error('status unavailable');
				return { ...status, web_db_path: state.device, web_running: state.running };
			},
			async manage(...args) {
				state.actions.push(args);
				return { message: 'removed' };
			}
		}
	});
	page.render(status);
	section.map.findElement = (attr, key) => {
		assert.equal(attr, 'data-field');
		return { querySelector(selector) {
			if (key === '_web_address' && selector === 'output') return output;
			if (key === '_reset_database' && selector === 'button') return button;
			assert.fail('Unexpected selector ' + key + ' ' + selector);
		} };
	};
	fields.web_db_path.cfgvalue = () => saved || undefined;
	fields.web_db_path.formvalue = () => state.input;
	state.edit = path => {
		state.input = path;
		fields.web_db_path.onchange(null, 'main', path);
		return button.disabled;
	};
	state.click = () => fields._reset_database.onclick(null, 'main');
	state.change = (key, value) => {
		fields[key].input = value;
		fields[key].onchange(null, 'main', value);
		return output.textContent;
	};
	return state;
}

test('Web loads the EasyTier package and device status once and offers the expected UCI choices', async () => {
	const state = webPage();
	const { page, section, fields } = state;
	assert.equal((await page.load()).web_version, 'easytier-web 2.7.2');
	assert.deepEqual(state.loads, ['easytier']);
	assert.equal(state.reads, 1);
	assert.equal(section.map.config, 'easytier');
	assert.deepEqual(fields.web_protocol.choices, ['udp', 'tcp']);
	assert.equal(fields.web_protocol.default, 'udp');
	assert.deepEqual(fields.web_weblog.choices, ['off', 'error', 'warn', 'info', 'debug', 'trace']);
});

test('unsupported or unknown Web versions preserve enrollment and audience settings without disabling OIDC', async () => {
	for (const status of [null, {}, { web_version: 'unknown' }, { web_version: 'easytier-core 2.7.2' },
		{ web_version: 'easytier-web 2.7.1', core_version: 'easytier-core 2.7.2' }]) {
		const state = webPage(custom, status);
		const { fields } = state;
		assert.equal(fields.web_config_server_host, undefined);
		assert.equal(fields._web_enrollment_version.type, 'dummy');
		assert.match(fields._web_enrollment_version.default, /Web 2\.7\.2/);
		assert.equal(fields.web_oidc_extra_audiences, undefined);
		assert.equal(fields._web_audiences_version.type, 'dummy');
		assert.match(fields._web_audiences_version.default, /Web 2\.7\.2/);
		assert.deepEqual(fields._web_audiences_version.dependencies, [{ web_oidc_enabled: '1' }]);
		assert.equal(fields.web_oidc_client_id.type, 'value');
		assert.equal(fields.web_api_host.type, 'value');
		if (!status) {
			state.failure = true;
			assert.equal(await state.page.load(), null);
			assert.equal(state.reads, 1);
			assert.deepEqual(state.loads, ['easytier']);
		}
	}
});

test('OIDC extra audiences are optional and use exact comma-separated IDs', () => {
	const { fields } = webPage(custom, { web_version: 'easytier-web 2.7.2-2d5d1c9e-20261223' });
	const audiences = fields.web_oidc_extra_audiences;
	assert.equal(fields._web_audiences_version, undefined);
	assert.equal(audiences.type, 'value');
	assert.equal(audiences.rmempty, true);
	for (const value of ['', audiences.placeholder, '123456', 'Project A,https://id.example.org/api,urn:example:app'])
		assert.equal(audiences.validate('main', value), true, value);
	for (const value of [',project', 'project,', 'a,,b', ' ', ' a', 'b ', 'a ,b', 'a, b', 'x\ty', '--help'])
		assert.match(audiences.validate('main', value), /audiences/, value);
});

test('the advertised enrollment address accepts external ports and protocols independently of the Web listener', () => {
	const { fields } = webPage(custom, { web_version: 'easytier-web-embed 2.8.0-abcdef', core_version: 'easytier-core 2.7.0' });
	const address = fields.web_config_server_host;
	assert.equal(fields._web_enrollment_version, undefined);
	assert.equal(address.type, 'value');
	assert.equal(address.rmempty, true);
	fields.web_enabled.input = '1';
	fields.web_protocol.input = 'udp';
	fields.web_port.input = '22020';
	for (const value of ['', address.placeholder, 'et.example.com', 'et.example.com:8443', 'udp://et.example.com',
		'tcp://et.example.com:11010', '192.168.1.1', '[2001:db8::1]', 'ws://[2001:db8::1]:1', 'wss://gateway.example.com:65535'])
		assert.equal(address.validate('main', value), true, value);
	for (const value of ['http://et.example.org', 'udp://', 'udp://bad host', 'host:', 'host:0', 'host:65536',
		'udp://user:pw@host', 'host/path', 'host?x', 'host#x', '::1', '[bad]', '999.1.1.1', 'host;test'])
		assert.match(address.validate('main', value), /hostname/, value);
});

test('Web renders the shared styles and validation hooks', async () => {
	const root = await webPage().section.render();
	assert.ok(root.classList.contains('et-settings'));
	assert.equal(root.children[0].attrs.href, 'easytier/easytier.css');
	for (const event of ['validation-failure', 'validation-success'])
		assert.equal(typeof root[event], 'function');
});

test('one anonymous UCI section contains every Web setting once and isolates database deletion', () => {
	const { fields, tabs, section } = webPage();
	assert.equal(section.anonymous, true);
	assert.equal(section.addremove, false);
	const expected = {
		general: ['web_enabled', 'web_protocol', 'web_port', 'web_api_port', 'web_html_port', '_web_address'],
		network: ['web_html_addr', 'web_api_addr', 'web_api_host', 'web_config_server_host', 'web_fw_web', 'web_fw_api'],
		accounts: ['web_disable_registration', 'web_allow_auto_create_user', 'web_oidc_enabled',
			'web_oidc_issuer_url', 'web_oidc_client_id', 'web_oidc_client_secret', 'web_oidc_redirect_url',
			'web_oidc_username_claim', 'web_oidc_scopes', 'web_oidc_extra_audiences',
			'web_oidc_frontend_base_url', 'web_oidc_disable_pkce'],
		gateway: ['web_gateway_peer_url', 'web_gateway_relay_data', 'web_heartbeat_min_response_ms',
			'web_heartbeat_timeout_ms', 'web_webhook_enabled', 'web_webhook_url', 'web_webhook_secret',
			'web_internal_auth_token', 'web_web_instance_id', 'web_web_instance_api_base_url'],
		advanced: ['web_weblog', 'webbin', 'web_geoip_db', 'web_db_path'],
		maintenance: ['_reset_database']
	};
	assert.deepEqual(Object.keys(tabs), Object.keys(expected));
	for (const [tab, keys] of Object.entries(expected))
		assert.deepEqual(tabs[tab].keys, keys);
	assert.match(tabs.maintenance.description, /cannot be undone/);
	assert.equal(fields._reset_database.type, 'button');
	assert.equal(fields._reset_database.inputstyle, 'remove');
	assert.equal(fields._web_address.type, 'dummy');
	assert.equal(fields._web_address.rawhtml, undefined);
	assert.equal(fields._web_address.href, undefined);
	for (const name of ['web_port', 'web_api_port', 'web_html_port'])
		assert.equal(fields[name].datatype, 'port');
});

test('address preview follows the HTML listener across tabs and never assumes a port', () => {
	const { fields, change, location } = webPage();
	const initial = () => fields._web_address.cfgvalue('main');
	fields.web_port.saved = '11010';
	fields.web_api_port.saved = '11211';
	fields.web_api_host.saved = 'https://api.example.org';
	fields.web_config_server_host.saved = 'tcp://et.example.org:443';
	assert.equal(initial(), 'Disabled');
	fields.web_enabled.saved = '1';
	assert.match(initial(), /HTML port/);
	fields.web_html_port.saved = '8080';
	assert.equal(initial(), 'http://router.lan:8080/');
	assert.equal(change('web_html_addr', '192.168.1.5'), 'http://192.168.1.5:8080/');
	assert.equal(change('web_html_port', '8443'), 'http://192.168.1.5:8443/');
	assert.equal(change('web_html_addr', '2001:db8::5'), 'http://[2001:db8::5]:8443/');
	location.hostname = '[fd00::1]';
	assert.equal(change('web_html_addr', '::'), 'http://[fd00::1]:8443/');
	assert.equal(change('web_html_addr', '0.0.0.0'), 'Unavailable');
	location.hostname = '127.0.0.1';
	assert.equal(change('web_html_addr', ''), 'Unavailable');
	assert.equal(change('web_enabled', '0'), 'Disabled');
	assert.match(change('web_enabled', '1'), /Unavailable/);
	assert.match(change('web_html_port', ''), /HTML port/);
});

test('address preview does not present invalid, loopback or injected URLs as usable', () => {
	const { change } = webPage();
	change('web_enabled', '1');
	change('web_html_port', '8080');
	for (const addr of ['127.0.0.1', '::1', '[::1]'])
		assert.match(change('web_html_addr', addr), /loopback/);
	for (const addr of ['http://malicious', '192.168.0.1@host', 'router/path', '<img src=x>', '999.1.1.1', '010.0.0.1'])
		assert.equal(change('web_html_addr', addr), 'Unavailable');
	change('web_html_addr', '');
	for (const port of ['0', '65536', '8080/path', '1234@host', '<script>'])
		assert.equal(change('web_html_port', port), 'Unavailable');
});

test('gateway validation follows live service, protocol and Webhook selections', () => {
	const { fields } = webPage();
	const validate = url => fields.web_gateway_peer_url.validate('main', url);
	const udp = 'UDP://[2001:db8::1]:11010';
	const tcp = 'tcp://web.example.org:11010';
	assert.equal(validate(tcp), true);
	fields.web_enabled.input = '1';
	assert.equal(validate(''), true);
	assert.equal(validate(udp), true);
	for (const url of [tcp, 'https://web.example.org', 'udp://', 'udp:///path', 'udp://bad host'])
		assert.match(validate(url), /protocol/);
	fields.web_protocol.input = 'tcp';
	assert.equal(validate(tcp), true);
	assert.match(validate(udp), /protocol/);
	fields.web_webhook_enabled.input = '1';
	assert.match(validate(tcp), /Webhook/);
	assert.equal(validate(''), true);
	fields.web_enabled.input = '0';
	assert.equal(validate(udp), true);
});

test('Webhook and OIDC options stay saved when their switches are off', () => {
	const { fields } = webPage();
	for (const key of ['web_webhook_url', 'web_webhook_secret', 'web_internal_auth_token',
		'web_web_instance_id', 'web_web_instance_api_base_url']) {
		assert.deepEqual(fields[key].dependencies, [{ web_webhook_enabled: '1' }]);
		assert.equal(fields[key].retain, true);
	}
	for (const key of Object.keys(fields).filter(key => key.startsWith('web_oidc_') && key !== 'web_oidc_enabled')) {
		assert.deepEqual(fields[key].dependencies, [{ web_oidc_enabled: '1' }]);
		assert.equal(fields[key].retain, true);
	}
	for (const key of ['web_internal_auth_token', 'web_webhook_secret', 'web_oidc_client_secret'])
		assert.equal(fields[key].password, true);
});

test('a read-only map cannot enable or invoke database deletion', async () => {
	const page = webPage();
	page.section.map.readonly = true;
	assert.equal(page.edit(custom), true);
	await page.click();
	assert.equal(page.reads, 0);
	assert.equal(page.prompts.length, 0);
	assert.deepEqual(page.actions, []);
});

test('unsaved edits disable reset and the handler independently rejects them', async () => {
	const page = webPage();
	assert.equal(page.edit(''), true);
	await page.click();
	assert.equal(page.reads, 0);
	assert.equal(page.prompts.length, 0);
	assert.deepEqual(page.actions, []);
	assert.equal(page.edit(custom), false);
});

test('staged paths, missing data, a running Web service or a failed status check block reset', async () => {
	for (const override of [{ device: '' }, { device: undefined }, { running: true }, { running: undefined }, { failure: true }]) {
		const page = Object.assign(webPage(), override);
		await page.click();
		assert.equal(page.prompts.length, 0);
		assert.deepEqual(page.actions, []);
		assert.equal(page.messages.length, 1);
	}
});

test('cancellation and changes during confirmation never call the reset helper', async () => {
	for (const change of [
		{ confirm: false }, { device: '/etc/easytier/new.db' }, { running: true }, { failure: true },
		{ changes: [['remove', 'main', 'web_db_path']] }, { changes: [['remove', 'main']] },
		{ changes: [['rename', 'main', 'other_path', 'web_db_path']] }
	]) {
		const page = webPage();
		page.onConfirm = () => Object.assign(page, change);
		await page.click();
		assert.equal(page.prompts.length, 1);
		assert.deepEqual(page.actions, []);
	}
});

test('confirmed reset shows all targets and rechecks them before the fixed management operation', async () => {
	for (const saved of ['', custom]) {
		const page = webPage(saved);
		page.changes = [['set', 'main', 'web_port', '11010']];
		const path = saved || '/etc/easytier/et.db';
		await page.click();
		assert.equal(page.prompts.length, 1);
		assert.deepEqual(page.prompts[0].split('\n').slice(-3), [path, path + '-wal', path + '-shm']);
		assert.equal(page.reads, 2);
		assert.deepEqual(page.actions, [['reset-database']]);
		assert.deepEqual(page.messages, ['removed']);
	}
});
