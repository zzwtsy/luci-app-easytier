// Optional browser checks. Keep Playwright and an OpenWrt checkout out of npm ci.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { openView, tabs } from './luci.mjs';

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT || 'playwright');
const output = process.env.BROWSER_OUTPUT;
const images = { status: 'Overview', config: 'Settings', diagnostics: 'Diagnostics', toml: 'ConfigurationFile', web: 'WebConsole' };
const passwords = {
	config: ['network_name', 'network_secret', 'vpn_portal_private_key'],
	web: ['web_oidc_client_secret', 'web_webhook_secret', 'web_internal_auth_token']
};

async function exercise(page, route, zh) {
	const tab = name => page.locator(`.cbi-tabmenu [data-tab="${name}"] a`);
	const input = name => page.locator(`[id="widget.cbid.easytier.main.${name}"]`);
	const field = name => page.locator(`[data-field="cbid.easytier.main.${name}"]`);
	const checkbox = name => field(name).getByRole('checkbox');
	const fill = async (name, value) => {
		await input(name).fill(value);
		await input(name).blur();
	};
	const reveal = async name => {
		if (!await field(name).isVisible())
			await field(name).locator('..').locator('summary').click();
	};
	const save = () => page.evaluate(() =>
		window.L.dom.findClassInstance(document.querySelector('.cbi-map')).save(null, true));

	switch (route) {
	case 'status': {
		const link = page.locator('.et-component a').first();
		await link.focus();
		await page.evaluate(() => window.view.refresh());
		assert(await link.evaluate(el => el === document.activeElement));
		await page.getByText(zh ? '加载节点' : 'Load Peers', { exact: true }).click();
		await page.getByText('Home-NAS', { exact: true }).waitFor();
		await page.locator('#easytier-program summary').click();
		assert(await page.locator('#et-core-path').isVisible());
		break;
	}
	case 'diagnostics': {
		await page.getByText('Travel-Router', { exact: true }).waitFor();
		const details = page.locator('tbody summary').nth(1);
		await details.press('Enter');
		await page.evaluate(() => window.view.refresh(false));
		assert(await details.evaluate(el => el === document.activeElement && el.parentElement.open));
		break;
	}
	case 'toml': {
		const editor = page.locator('#easytier-toml-config');
		const original = await editor.inputValue();
		assert(original.includes('REPLACE_WITH_YOUR_SECRET'));
		await editor.fill('dhcp = false');
		await page.getByText(zh ? '尚未保存' : 'Unsaved changes', { exact: true }).waitFor();
		await editor.fill(original);
		break;
	}
	case 'config': {
		const count = () => page.locator('.cbi-tabmenu li:visible').count();
		assert.equal(await count(), 6);
		await tab('general').press('ArrowRight');
		assert(await tab('listeners').evaluate(el => el === document.activeElement && el.getAttribute('aria-current') === 'page'));
		await tab('listeners').press('Home');
		await input('etcmd').selectOption('web');
		assert(await field('_machine_id').isVisible());
		await input('etcmd').selectOption('config');
		assert.equal(await count(), 2);
		assert(await field('_config_file').isVisible());
		await save();
		assert.deepEqual(await page.evaluate(() => [window.fixture.etcmd, window.fixture.network_secret]),
			['config', 'demo-only-value']);
		await tab('network').click();
		await checkbox('check').check();
		const addressError = zh ? /前导零/ : /leading zeros/;
		// Previously saved targets must be checked even if the add box is empty.
		await assert.rejects(save, addressError);
		await field('checkip').locator('.item').press('Delete');
		for (const value of ['10.0.0.1/24', '10.0.0.01']) {
			await fill('checkip', value);
			assert.equal(await input('checkip').getAttribute('aria-invalid'), 'true');
			assert.match(await field('checkip').locator('.et-error').innerText(), addressError);
			assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
			await assert.rejects(save, addressError);
		}
		await fill('checkip', '10.0.0.1');
		assert.equal(await input('checkip').getAttribute('aria-invalid'), 'false');
		await save();
		assert.deepEqual(await page.evaluate(() => window.fixture.checkip), ['10.0.0.1']);
		await tab('general').click();
		await input('etcmd').selectOption('etcmd');
		await fill('ip6addr', 'fd12::1');
		await checkbox('dhcpv6').check();
		await assert.rejects(save, /DHCPv6/);
		assert.equal(await input('dhcpv6_cidr').getAttribute('aria-invalid'), 'true');
		await fill('ip6addr', '');
		await fill('dhcpv6_cidr', 'fd12::/64');

		await reveal('derp_enabled');
		await checkbox('derp_enabled').check();
		await fill('network_name', '');
		await assert.rejects(save, /DERP/);
		assert.equal(await input('network_name').getAttribute('aria-invalid'), 'true');
		await fill('network_name', 'home-lab');
		for (const secret of ['', 'aaaaaaaaaaaaaaaa']) {
			await fill('network_secret', secret);
			await assert.rejects(save, /UTF-8/);
			assert.equal(await input('network_secret').getAttribute('aria-invalid'), 'true');
		}
		await input('network_secret').focus();
		assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
		await fill('network_secret', 'Mesh-Private-123456');
		// Empty, optional fields still need to enforce cross-field requirements.
		await assert.rejects(save, /DERP/);
		assert.equal(await input('derp_map').getAttribute('aria-invalid'), 'true');
		await input('derp_peers').fill('derp://relay.example.org:443');
		await input('derp_peers').press('Enter');
		await tab('security').click();
		await checkbox('disable_encryption').check();
		await assert.rejects(save, zh ? /加密/ : /encryption/);
		await checkbox('disable_encryption').uncheck();

		await tab('advanced').click();
		await reveal('extra_args');
		await input('extra_args').fill('--secure-mode=false');
		await assert.rejects(save, /--credential/);
		await input('extra_args').fill('');
		await reveal('enable_udp_fec');
		assert(await field('enable_udp_fec_kcp').isHidden());
		await checkbox('enable_udp_fec').check();
		await checkbox('enable_udp_fec_kcp').check();
		await checkbox('enable_udp_fec_quic').check();
		await save();
		assert.deepEqual(await page.evaluate(() => [window.fixture.dhcpv6_cidr, window.fixture.derp_enabled,
			window.fixture.enable_udp_fec]), ['fd12::/64', '1', '1']);

		await tab('advanced').click();
		await reveal('enable_udp_fec');
		await checkbox('enable_udp_fec').uncheck();
		assert(await field('enable_udp_fec_quic').isHidden());
		await tab('general').click();
		await reveal('derp_enabled');
		await checkbox('derp_enabled').uncheck();
		assert(await field('derp_peers').isHidden());
		await save();
		assert.deepEqual(await page.evaluate(() => [window.fixture.derp_enabled || '0', window.fixture.derp_peers,
			window.fixture.enable_udp_fec || '0', window.fixture.enable_udp_fec_kcp, window.fixture.enable_udp_fec_quic]),
			['0', ['derp://relay.example.org:443'], '0', '1', '1']);

		await tab('advanced').click();
		await reveal('accept_dns');
		await checkbox('accept_dns').check();
		await fill('tld_dns_zone', 'lab.example.');
		const dnsmasq = field('_dnsmasq').locator('output');
		assert.match(await dnsmasq.innerText(), /list server '\/lab\.example\/100\.100\.100\.101'/);
		await fill('dns_records', 'nas A ::1');
		await assert.rejects(save, /IPv4/);
		await fill('dns_records', 'nas A 10.0.0.8');
		await input('dns_records').press('Enter');
		assert.equal(await field('dns_records').locator('.item').count(), 1);
		await input('dns_records').fill('NAS CNAME files');
		await input('dns_records').press('Enter');
		assert.equal(await field('dns_records').locator('.item').count(), 2);
		await assert.rejects(save, /CNAME/);
		await field('dns_records').locator('.item').last().press('Delete');
		await reveal('extra_args');
		await fill('extra_args', '--config-dir');
		await assert.rejects(save, zh ? /临时配置文件/ : /temporary configuration file/);
		await fill('extra_args', '');
		await tab('relay').click();
		await reveal('port_forward');
		await fill('port_forward', 'tcp://127.0.0.1:0/10.0.0.8:80 # NAS');
		await assert.rejects(save, /tcp:\/\//);
		const rule = 'tcp://127.0.0.1:8080/10.0.0.8:80 # NAS';
		await fill('port_forward', rule);
		await save();
		assert.deepEqual(await page.evaluate(() => [window.fixture.dns_records, window.fixture.port_forward]),
			[['nas A 10.0.0.8'], [rule]]);
		await tab('advanced').click();
		await reveal('accept_dns');
		await checkbox('accept_dns').uncheck();
		assert(await field('_dnsmasq').isHidden());
		await save();
		assert.deepEqual(await page.evaluate(() => window.fixture.dns_records), ['nas A 10.0.0.8']);

		await tab('security').click();
		const summary = field('vpn_portal').locator('..').locator('summary');
		await summary.click();
		await fill('vpn_portal', 'wg://0.0.0.0:51820');
		await summary.click();
		await assert.rejects(save);
		assert(await field('vpn_portal_private_key').isVisible());
		assert.equal(await input('vpn_portal_private_key').getAttribute('aria-invalid'), 'true');
		break;
	}
	case 'web': {
		await fill('web_html_port', '32456');
		assert.match(await field('_web_address').innerText(), /192\.168\.1\.1:32456/);
		await tab('network').click();
		await fill('web_config_server_host', 'tcp://host:70000');
		await assert.rejects(save);
		assert.equal(await input('web_config_server_host').getAttribute('aria-invalid'), 'true');
		await fill('web_config_server_host', 'tcp://et.example.org:443');
		await save();
		assert.equal(await page.evaluate(() => window.fixture.web_config_server_host), 'tcp://et.example.org:443');
		await tab('general').click();
		assert.match(await field('_web_address').innerText(), /192\.168\.1\.1:32456/);
		await tab('accounts').click();
		await reveal('web_oidc_enabled');
		await checkbox('web_oidc_enabled').check();
		await fill('web_oidc_extra_audiences', 'project-id,,other-client');
		await assert.rejects(save, zh ? /受众/ : /audience/);
		await fill('web_oidc_extra_audiences', 'project-id,other-client');
		await save();
		await tab('accounts').click();
		await reveal('web_oidc_enabled');
		await checkbox('web_oidc_enabled').uncheck();
		assert(await field('web_oidc_extra_audiences').isHidden());
		await save();
		assert.equal(await page.evaluate(() => window.fixture.web_oidc_extra_audiences), 'project-id,other-client');
		await tab('gateway').click();
		await fill('web_gateway_peer_url', 'tcp://router:11010');
		assert(await input('web_gateway_peer_url').evaluate(el => el.getAttribute('aria-invalid') === 'true' &&
			document.getElementById(el.getAttribute('aria-errormessage')).textContent));
		break;
	}
	default: throw Error('Missing browser scenario for ' + route);
	}
}

async function checkView(browser, route, language, width) {
	const page = await browser.newPage({
		viewport: { width, height: width === 1024 ? 1600 : 844 }, locale: language, colorScheme: 'dark'
	});
	const errors = [];
	page.setDefaultTimeout(5000);
	page.on('pageerror', error => errors.push(error.message));
	page.on('console', message => {
		if (['warning', 'error'].includes(message.type()))
			errors.push(message.text());
	});
	const checkLayout = async () => {
		assert.doesNotMatch(await page.locator('#maincontent').innerText(),
			/unhandled error|failed to compile|runtime error|ReferenceError|undefined|\[object Object\]|demo-only-value|Mesh-Private-123456/i);
		assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
	};
	console.log(language, width, route);
	const { url, title } = await openView(page, route, language);
	assert.equal(page.url(), url);
	assert.equal(await page.title(), 'EasyTier · LuCI');
	assert.equal(await page.locator('#tabmenu li.active a').innerText(), title);
	assert.match(await page.locator('#view').innerText(), /EasyTier/);
	await checkLayout();
	// LuCI switches inputs to password on the next animation frame, including hidden tabs.
	for (const name of passwords[route] ?? [])
		await page.locator(`[id="widget.cbid.easytier.main.${name}"][type="password"]`).waitFor({ state: 'attached' });
	const captureAfter = ['status', 'diagnostics', 'toml'].includes(route);
	if (captureAfter)
		await exercise(page, route, language === 'zh-CN');
	if (output) {
		await page.evaluate(async () => {
			document.activeElement.blur();
			window.scrollTo(0, 0);
			await document.fonts.ready;
		});
		const dir = join(output, language, String(width));
		mkdirSync(dir, { recursive: true });
		const box = await page.locator('#maincontent').boundingBox();
		await page.screenshot({
			path: join(dir, images[route] + '.png'), animations: 'disabled', fullPage: true,
			clip: { x: 0, y: 0, width, height: Math.ceil(box.y + box.height + 24) }
		});
	}
	if (!captureAfter)
		await exercise(page, route, language === 'zh-CN');
	await checkLayout();
	assert.deepEqual(errors, []);
	await page.close();
}

assert.deepEqual(Object.keys(tabs).sort(), Object.keys(images).sort());
const browser = await chromium.launch({ executablePath: process.env.CHROME });
try {
	for (const language of ['zh-CN', 'en-US'])
		for (const width of [1024, 375])
			for (const route of Object.keys(tabs))
				await checkView(browser, route, language, width);
} finally {
	await browser.close();
}
