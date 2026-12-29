import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { text } from '../lib/luci/dom.mjs';
import { overview } from '../lib/luci/overview.mjs';

const release = {
	id: 'check-1', state: 'available', path: '/usr/bin/easytier-core', arch: 'armv7hf',
	current: '2.7.0', cli: '2.6.5', version: '2.7.2', size: 26214400
};
const installed = { ...release, state: 'installed', current: release.version, cli: release.version };

async function setup(overrides = {}, writable = true) {
	const state = await overview({ core_version: 'easytier-core 2.7.0', ...overrides }, writable);
	state.reply = { code: 0, stdout: JSON.stringify({ success: true, id: release.id }) };
	state.updateStatus = () => release;
	return state;
}

test('checks are manual and bind the confirmed version and paths to a single update job', async () => {
	const state = await setup();
	const { update, check, source, installUpdate } = state.refs;
	assert.equal(source.value, 'direct');
	assert.equal(installUpdate.disabled, true);
	assert.match(text(update), /easytier-core 2.7.0/);
	await state.poll();
	assert.deepEqual(state.management, []);
	await check.click();
	assert.deepEqual(state.management, [['check-update']]);
	assert.equal(installUpdate.disabled, false);
	assert.match(text(update), /Installed CLI · 2\.6\.5/);
	assert.match(text(update), /2\.7\.2.*armv7hf.*25\.0 MiB/);
	assert.equal(update.querySelectorAll('a')[0].attrs.href, 'https://github.com/EasyTier/EasyTier/releases/tag/v2.7.2');
	let prompt;
	state.confirm = message => { prompt = message; return false; };
	await installUpdate.click();
	assert.match(prompt, /2\.7\.2/);
	assert.ok(prompt.includes('/usr/bin/easytier-core\n/usr/bin/easytier-cli'));
	assert.equal(state.management.length, 1);
	assert.equal(installUpdate.disabled, false);
	state.confirm = () => true;
	const phases = ['downloading', 'verifying', 'installing', 'installed'];
	const messages = [];
	state.updateStatus = () => {
		messages.push(text(update));
		if (phases.length === 1) state.status.core_version = 'easytier-core 2.7.2';
		return { ...installed, state: phases.shift() };
	};
	await installUpdate.click();
	assert.deepEqual(state.management[1], ['install-update', release.id, 'direct']);
	assert.match(messages.join('\n'), /Downloading.*\n.*Verifying.*\n.*Validating/s);
	assert.match(text(update), /Installed Core · 2\.7\.2.*Installed CLI · 2\.7\.2.*restart/);
	assert.equal(installUpdate.disabled, true);
	assert.deepEqual(state.actions, []);
});

test('initial installation can use the fixed proxy for the download only', async () => {
	const state = await setup({ core_installed: false, core_version: 'unknown' });
	const { update, check, source, installUpdate } = state.refs;
	source.value = 'gh-proxy';
	state.updateStatus = () => ({ ...release, current: '', cli: '' });
	await check.click();
	assert.match(text(update), /Not installed.*available to install/);
	state.confirm = () => true;
	state.updateStatus = () => ({ id: release.id, state: 'failed', reason: 'checksum' });
	await installUpdate.click();
	assert.deepEqual(state.management, [['check-update'], ['install-update', release.id, 'gh-proxy']]);
	assert.match(text(update), /Nothing was installed/);
	assert.equal(check.disabled, false);
	assert.equal(installUpdate.disabled, true);
});

test('custom prefixes are optional for checks and are confirmed only after normalization', async () => {
	const state = await setup();
	const { check, source, proxy, proxyHelp, proxyError, installUpdate } = state.refs;
	assert.equal(proxy.hidden, true);
	assert.equal(proxy.disabled, true);
	assert.equal(proxyHelp.hidden, true);
	source.value = 'custom';
	source.change();
	assert.equal(proxy.hidden, false);
	assert.equal(proxy.disabled, false);
	assert.equal(proxyHelp.hidden, false);
	assert.match(proxy.attrs['aria-describedby'], /et-update-proxy-help et-update-proxy-error/);
	proxy.value = 'http://example.org';
	await check.click();
	await installUpdate.click();
	assert.deepEqual(state.management, [['check-update']]);
	assert.equal(installUpdate.disabled, false);
	assert.equal(state.document.activeElement, proxy);
	assert.equal(proxy.attrs['aria-invalid'], 'true');
	assert.match(text(proxyError), /HTTPS/);
	proxy.value = '  https://proxy.example.org:8443/path  ';
	proxy.input();
	assert.equal(text(proxyError), '');
	assert.equal(proxy.attrs['aria-invalid'], undefined);
	const prefix = 'https://proxy.example.org:8443/path/';
	let prompt;
	state.confirm = message => { prompt = message; return false; };
	await installUpdate.click();
	assert.ok(prompt.includes('Custom proxy\n' + prefix + '\n'));
	assert.equal(proxy.value, prefix);
	assert.equal(installUpdate.disabled, false);
	assert.equal(state.management.length, 1);
	state.confirm = () => true;
	state.updateStatus = () => installed;
	await installUpdate.click();
	assert.deepEqual(state.management[1], ['install-update', release.id, 'custom', prefix]);
	assert.deepEqual(state.saved, {});
	const fresh = await setup();
	assert.equal(fresh.refs.source.value, 'direct');
	assert.equal(fresh.refs.proxy.value, '');
});

test('custom proxy rules match the shared prefix fixtures without losing the checked release', async () => {
	const state = await setup();
	const { check, source, proxy, installUpdate } = state.refs;
	source.value = 'custom';
	source.change();
	await check.click();
	const cases = readFileSync(new URL('../fixtures/update-proxy.txt', import.meta.url), 'utf8').split('\n').filter(Boolean);
	const maxHost = [63, 63, 63, 61].map(n => 'a'.repeat(n)).join('.');
	const prefix = 'https://proxy.example.org/'.padEnd(511, 'a');
	cases.push('ok|https://' + maxHost, 'bad|https://' + maxHost + 'b',
		'ok|' + prefix, 'ok|' + prefix + '/', 'bad|' + prefix + 'x', 'bad|' + prefix + 'x/');
	for (const line of cases) {
		const [, kind, value] = /^(ok|bad)\|(.*)$/.exec(line);
		proxy.value = value;
		proxy.input();
		let prompt = '';
		state.confirm = message => { prompt = message; return false; };
		await installUpdate.click();
		assert.equal(!!prompt, kind === 'ok', line);
		assert.equal(proxy.attrs['aria-invalid'] === 'true', kind === 'bad', line);
		assert.equal(installUpdate.disabled, false, line);
	}
	assert.deepEqual(state.management, [['check-update']]);
});

test('switching download methods hides the custom prefix and keeps it out of other requests', async () => {
	for (const method of ['direct', 'gh-proxy']) {
		const state = await setup();
		const { check, source, proxy, proxyHelp, proxyError, installUpdate } = state.refs;
		source.value = 'custom';
		source.change();
		await check.click();
		proxy.value = 'not a URL';
		await installUpdate.click();
		source.value = method;
		source.change();
		assert.equal(proxy.hidden, true);
		assert.equal(proxy.disabled, true);
		assert.equal(proxyHelp.hidden, true);
		assert.equal(text(proxyError), '');
		state.confirm = () => true;
		state.updateStatus = () => installed;
		await installUpdate.click();
		assert.deepEqual(state.management, [['check-update'], ['install-update', release.id, method]]);
	}
});

test('pending path changes, concurrent edits and untrusted download methods prevent installation', async () => {
	for (const change of ['unsaved', 'pending', 'applied', 'proxy']) {
		const state = await setup();
		const { check, corePath, source, installUpdate } = state.refs;
		await check.click();
		state.confirm = () => true;
		if (change === 'unsaved') {
			corePath.value = '/opt/easytier-core';
			corePath.input();
			assert.equal(installUpdate.disabled, true);
		}
		if (change === 'pending') state.changes = [['set', 'main', 'easytierbin', '/opt/easytier-core']];
		if (change === 'applied') state.confirm = () => { state.status.easytierbin = '/opt/easytier-core'; return true; };
		if (change === 'proxy') source.value = 'https://example.org/';
		await installUpdate.click();
		assert.deepEqual(state.management, [['check-update']], change);
		assert.equal(installUpdate.disabled, true);
	}
});

test('read-only users and competing actions cannot initiate another update', async () => {
	const viewer = await setup({}, false);
	assert.equal(viewer.refs.source.disabled, true);
	assert.equal(viewer.refs.proxy.disabled, true);
	await viewer.refs.check.click();
	assert.deepEqual(viewer.management, []);
	const state = await setup();
	state.select();
	const pending = Promise.withResolvers();
	state.updateStatus = () => pending.promise;
	const { check, install, installUpdate, start, source, proxy, update } = state.refs;
	source.value = 'custom';
	source.change();
	const request = check.click();
	for (const control of [check, install, installUpdate, start, source, proxy]) assert.equal(control.disabled, true);
	await check.click();
	await install.click();
	pending.resolve({ ...release, state: 'current', current: release.version, cli: release.version });
	await request;
	assert.match(text(update), /No newer stable/);
	assert.equal(installUpdate.disabled, true);
	assert.equal(install.disabled, false);
	assert.deepEqual(state.management, [['check-update']]);
});

test('a newer CLI prevents a combined downgrade even when Core could be upgraded', async () => {
	const state = await setup();
	const { check, update, installUpdate } = state.refs;
	state.updateStatus = () => ({ ...release, state: 'current', cli: '2.8.0' });
	await check.click();
	assert.match(text(update), /2\.7\.0.*2\.8\.0.*Downgrades are not supported.*2\.7\.2/);
	assert.equal(installUpdate.disabled, true);
	await installUpdate.click();
	assert.deepEqual(state.management, [['check-update']]);
});

test('stale jobs and invalid metadata never enable installation or produce download links', async () => {
	const state = await setup();
	const { check, update, installUpdate } = state.refs;
	for (const result of [{ id: 'other' }, { state: 'unknown' }, { path: '/opt/other' }, { version: '../other' }, { size: 0 }]) {
		state.updateStatus = () => ({ ...release, ...result });
		await check.click();
		assert.equal(installUpdate.disabled, true);
		assert.equal(update.querySelectorAll('a').length, 0);
		assert.equal(check.disabled, false);
	}
});

test('rechecking after a manual upload or an external version change is required', async () => {
	const state = await setup();
	const { check, update, installUpdate, install } = state.refs;
	await check.click();
	state.select('release.zip');
	await install.click();
	assert.equal(installUpdate.disabled, true);
	assert.equal(update.querySelectorAll('a').length, 0);
	await check.click();
	assert.equal(installUpdate.disabled, false);
	state.status.core_version = 'easytier-core 2.7.1';
	await state.poll();
	assert.equal(installUpdate.disabled, true);
	assert.equal(update.querySelectorAll('a').length, 0);
});

test('request failures clear old results, announce the error and unlock retry', async () => {
	const state = await setup();
	const { check, update, installUpdate } = state.refs;
	await check.click();
	state.reply = { code: 1, stdout: JSON.stringify({ success: false, message: 'Already busy' }) };
	await check.click();
	assert.match(text(update), /Already busy/);
	const status = update.querySelectorAll('p').find(el => el.attrs.role === 'status');
	assert.ok(status.classList.contains('et-error'));
	assert.equal(check.disabled, false);
	assert.equal(installUpdate.disabled, true);
	state.reply = { code: 0, stdout: JSON.stringify({ success: true, id: release.id }) };
	await check.click();
	assert.equal(status.classList.contains('et-error'), false);
	assert.equal(installUpdate.disabled, false);
	for (const [reason, expected] of [
		['arch', /device architecture/], ['install', /target directory/], ['proxy', /public IP address/], ['toString', /operation failed/]
	]) {
		state.updateStatus = () => ({ id: release.id, state: 'failed', reason });
		await check.click();
		assert.match(text(update), expected);
		assert.equal(installUpdate.disabled, true);
	}
});

test('reopening the panel can follow an active job without requesting another download', async () => {
	const state = await setup();
	const { program, update, check } = state.refs;
	program.open = true;
	state.updateStatus = () => ({ state: 'downloading', id: release.id });
	await program.toggle();
	assert.match(text(update), /may still be updating/);
	assert.equal(check.disabled, false);
	const phases = ['installing', 'installed'];
	state.updateStatus = () => ({ ...installed, state: phases.shift() });
	await program.toggle();
	assert.match(text(update), /Core and CLI installed/);
	assert.deepEqual(state.management, []);
	assert.deepEqual(state.actions, []);
});

test('a delayed status read on opening the panel cannot overwrite a newer check', async () => {
	const state = await setup();
	const { program, check, installUpdate } = state.refs;
	const pending = Promise.withResolvers();
	program.open = true;
	state.updateStatus = () => pending.promise;
	const opening = program.toggle();
	state.updateStatus = () => release;
	await check.click();
	pending.resolve({ state: 'downloading', id: 'obsolete' });
	await opening;
	assert.equal(installUpdate.disabled, false);
	assert.deepEqual(state.management, [['check-update']]);
});
