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
		await field('check').getByRole('checkbox').check();
		const target = input('checkip');
		const addressError = zh ? /前导零/ : /leading zeros/;
		// Previously saved targets must be checked even if the add box is empty.
		await assert.rejects(save, addressError);
		await field('checkip').locator('.item').press('Delete');
		for (const value of ['10.0.0.1/24', '10.0.0.01']) {
			await target.fill(value);
			await target.blur();
			assert.equal(await target.getAttribute('aria-invalid'), 'true');
			assert.match(await field('checkip').locator('.et-error').innerText(), addressError);
			assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
			await assert.rejects(save, addressError);
		}
		await target.fill('10.0.0.1');
		await target.blur();
		assert.equal(await target.getAttribute('aria-invalid'), 'false');
		await save();
		assert.deepEqual(await page.evaluate(() => window.fixture.checkip), ['10.0.0.1']);
		await tab('general').click();
		await input('etcmd').selectOption('etcmd');
		await tab('security').click();
		const summary = field('vpn_portal').locator('..').locator('summary');
		await summary.click();
		await input('vpn_portal').fill('wg://0.0.0.0:51820');
		await input('vpn_portal').blur();
		await summary.click();
		await assert.rejects(save);
		assert(await field('vpn_portal_private_key').isVisible());
		assert.equal(await input('vpn_portal_private_key').getAttribute('aria-invalid'), 'true');
		break;
	}
	case 'web': {
		await input('web_html_port').fill('32456');
		await input('web_html_port').blur();
		assert.match(await field('_web_address').innerText(), /192\.168\.1\.1:32456/);
		await tab('gateway').click();
		const gateway = input('web_gateway_peer_url');
		await gateway.fill('tcp://router:11010');
		await gateway.blur();
		assert(await gateway.evaluate(el => el.getAttribute('aria-invalid') === 'true' &&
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
			/unhandled error|failed to compile|runtime error|ReferenceError|undefined|\[object Object\]|demo-only-value/i);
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
