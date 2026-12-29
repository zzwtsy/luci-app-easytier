import assert from 'node:assert/strict';
import { test } from 'node:test';
import derpPeers from '../fixtures/peers-2.7.2-derp.json' with { type: 'json' };
import { text } from '../lib/luci/dom.mjs';
import { overview } from '../lib/luci/overview.mjs';

test('disabled, absent, stopped, running and unknown states do not depend on version detection', async () => {
	const { page, refs, status } = await overview();
	assert.match(text(refs.core), /Stopped.*Version unknown.*Open Diagnostics/);
	assert.match(text(refs.web), /Disabled.*Open Settings/);
	assert.equal(refs.start.style.display, '');
	page.updateStatus({ ...status, core_enabled: false });
	assert.equal(refs.start.style.display, 'none');
	assert.equal(refs.core.children.at(-1).href, 'admin/vpn/easytier/config');
	page.updateStatus({ ...status, core_installed: false });
	assert.match(text(refs.core), /Not installed/);
	assert.equal(refs.start.style.display, 'none');
	page.updateStatus({ ...status, core_installed: false, core_running: true });
	assert.match(text(refs.core), /Running/);
	assert.equal(refs.stop.style.display, '');
	assert.equal(refs.restart.style.display, 'none');
	page.updateStatus(null);
	assert.equal(text(refs.core), 'Unknown');
	assert.equal(refs.start.style.display, 'none');
	assert.equal(page.handleSaveApply, null);
});

test('Web alone can start, retry a delayed status, and stop the whole service', async () => {
	const state = await overview({ core_installed: false, core_enabled: false, web_enabled: true });
	const { refs, status } = state;
	let count = 0;
	state.readStatus = () => ({ ...status, web_running: ++count === 2 });
	assert.equal(refs.start.style.display, '');
	await refs.start.click();
	assert.equal(count, 2);
	assert.equal(refs.restart.style.display, '');
	assert.match(text(refs.web), /Running/);
	assert.equal(state.notifications[0].level, 'info');
	await refs.stop.click();
	assert.deepEqual(state.actions, ['start', 'stop']);
	assert.equal(refs.start.style.display, '');
	assert.match(text(refs.web), /Stopped/);
});

test('a failed request or partial startup cannot report success', async () => {
	const state = await overview({ web_enabled: true, web_running: true });
	await state.refs.restart.click();
	assert.equal(state.notifications[0].level, 'warning');
	assert.equal(state.reads, 4);
	state.service = () => ({ code: 1, stderr: 'denied' });
	await state.refs.stop.click();
	assert.deepEqual(state.notifications[1], { level: 'error', message: 'denied' });
	assert.equal(state.refs.stop.disabled, false);
	assert.equal(await state.common.requestService('unknown'), false);
	assert.deepEqual(state.actions, ['restart', 'stop']);
});

test('pre-action polling cannot overwrite results or trigger concurrent actions', async () => {
	const state = await overview();
	const { refs } = state;
	const stale = Promise.withResolvers();
	state.readStatus = () => stale.promise;
	const poll = state.poll();
	state.readStatus = () => ({ ...state.status, core_running: true });
	const request = refs.start.click();
	assert.equal(refs.start.disabled, true);
	await refs.start.click();
	await state.poll();
	await request;
	stale.resolve(state.status);
	await poll;
	assert.match(text(refs.core), /Running/);
	assert.deepEqual(state.actions, ['start']);
	assert.equal(state.reads, 3);
	state.document.hidden = true;
	await state.poll();
	assert.equal(state.reads, 3);
});

test('service and interface failures are independent and missing counters differ from zero', async () => {
	const state = await overview();
	assert.equal(text(state.refs.ifaceRx), '0');
	state.network = { available: false, interface: 'tun0', rx_bytes: '0' };
	await state.poll();
	assert.equal(text(state.refs.ifaceRx), '—');
	state.network = null;
	await state.poll();
	assert.match(text(state.refs.core), /Stopped/);
	state.status = null;
	state.network = { available: true, interface: 'mesh0' };
	await state.poll();
	assert.equal(text(state.refs.core), 'Unknown');
	assert.equal(text(state.refs.ifaceName), 'mesh0');
});

test('overview separates IP addresses and readable counters from raw TUN statistics', async () => {
	const { page, refs } = await overview({ etcmd: 'config', core_installed: false });
	assert.equal(text(refs.mode), 'Configuration File');
	assert.equal(refs.program.open, true);
	const addresses = 'tun0 inet 10.0.0.1/24 scope global\ntun0 inet6 fd80::1/64 scope global';
	page.updateNetinfo({ addresses, rx_bytes: '1536', tx_bytes: '1048576' });
	assert.equal(text(refs.ifaceAddresses), '10.0.0.1/24\nfd80::1/64');
	assert.equal(text(refs.ifaceRaw), addresses);
	assert.equal(text(refs.rx), '1.5 KiB');
	assert.equal(text(refs.tx), '1.0 MiB');
	assert.equal(text(refs.ifaceTx), '1048576');
	page.updateNetinfo({ rx_bytes: '0', tx_bytes: '' });
	assert.equal(text(refs.rx), '0 B');
	assert.equal(text(refs.tx), '—');
});

test('DERP internal links do not count as remote peers, including across instances', async () => {
	const state = await overview({ core_running: true }, false);
	const { refs } = state;
	state.queryPeers = () => ({ output: JSON.stringify(derpPeers) });
	await refs.loadPeers.click();
	assert.equal(text(refs.peerCount), '0');
	assert.equal(text(refs.peers), 'No remote peers.');

	// A missing IPv4 address or an overlay-like name does not identify an internal link.
	state.queryPeers = () => ({ output: JSON.stringify([
		{ instance_id: 'a', result: derpPeers },
		{ instance_id: 'b', result: [
			{ hostname: 'internal', cost: 'Ring' },
			{ hostname: 'overlay-7', ipv6: 'fd00::7', cost: 'p2p' },
			{ hostname: 'mobile', cost: 'relay' }
		] }
	]) });
	await refs.loadPeers.click();
	assert.equal(text(refs.peerCount), '2');
	assert.match(text(refs.peers), /overlay-7.*fd00::7.*Direct.*mobile.*Relay/);
	assert.doesNotMatch(text(refs.peers), /internal|local1|overlay-976993051/);
});

test('peer preview is on demand, excludes local rows, limits output and respects manual collapse', async () => {
	const state = await overview({ core_running: true, web_installed: false }, false);
	const { refs } = state;
	assert.equal(refs.program.open, false);
	await state.poll();
	assert.equal(state.peerReads, 0);
	const rows = Array.from({ length: 6 }, (_, i) => ({
		hostname: 'router' + i, cidr: '10.0.0.2/24', cost: 'p2p', lat_ms: '3.5'
	}));
	rows.push({ hostname: 'self', cost: 'Local' });
	state.queryPeers = () => ({ success: true, output: JSON.stringify([{ instance_id: 'x', result: rows }]) });
	await refs.loadPeers.click();
	await state.poll();
	assert.equal(state.peerReads, 1);
	assert.equal(text(refs.peerCount), '6');
	assert.match(text(refs.peerUpdated), /^Last updated:/);
	assert.match(text(refs.peers), /router0.*10\.0\.0\.2\/24.*Direct.*3.5 ms/);
	assert.doesNotMatch(text(refs.peers), /router5|self/);
	state.queryPeers = () => ({ output: '[]' });
	await refs.loadPeers.click();
	assert.equal(text(refs.peerCount), '0');
	for (const reply of [{ success: false, output: '[]' }, { success: true, output: 'not JSON' }]) {
		state.queryPeers = () => reply;
		await refs.loadPeers.click();
		assert.equal(text(refs.peerCount), '—');
		assert.match(text(refs.peers), /Unable to load/);
		assert.equal(text(refs.peerUpdated), '');
	}
	refs.web.children.at(-1).click();
	assert.equal(refs.program.open, true);
	refs.program.open = false;
	await state.poll();
	assert.equal(refs.program.open, false);
});

test('stopping Core invalidates an in-flight preview and prevents stale rows on restart', async () => {
	const state = await overview({ core_running: true });
	const pending = Promise.withResolvers();
	state.queryPeers = () => pending.promise;
	const first = state.refs.loadPeers.click();
	await state.refs.loadPeers.click();
	await state.poll();
	assert.equal(state.peerReads, 1);
	state.status.core_running = false;
	await state.poll();
	assert.equal(state.refs.loadPeers.disabled, true);
	state.status.core_running = true;
	await state.poll();
	pending.resolve({ output: '[{"hostname":"stale"}]' });
	await first;
	assert.equal(text(state.refs.peers), '');
	assert.equal(text(state.refs.peerCount), '—');
});

test('preview rejects failed instances and discards old peers when active Core settings change', async () => {
	const state = await overview({ core_running: true });
	const { refs } = state;
	state.queryPeers = () => ({ output: '{"warnings":[{"error":"warning"}],"peers":[]}' });
	await refs.loadPeers.click();
	assert.equal(text(refs.peerCount), '0');
	state.queryPeers = () => ({ output: '[{"instance_id":"a","error":"unavailable","result":null}]' });
	await refs.loadPeers.click();
	assert.equal(text(refs.peerCount), '—');
	state.queryPeers = () => ({ output: '[{"hostname":"router"}]' });
	for (const [key, value] of [['interface', 'tun2'], ['easytierbin', '/opt/core'], ['etcmd', 'config']]) {
		await refs.loadPeers.click();
		assert.equal(text(refs.peerCount), '1');
		state.status[key] = value;
		await state.poll();
		assert.equal(text(refs.peerCount), '—');
		assert.doesNotMatch(text(refs.peers), /router/);
	}
});

test('read-only sessions can refresh, management messages are translated, and non-zero exits fail', async () => {
	const state = await overview({}, false);
	state.select();
	for (const button of [state.refs.start, state.refs.save, state.refs.install]) {
		assert.equal(button.disabled, true);
		await button.click();
	}
	assert.deepEqual(state.actions, []);
	assert.equal(state.uploads, 0);
	await state.refs.refresh.click();
	assert.equal(state.reads, 2);
	state.reply = { code: 0, stdout: JSON.stringify({ success: true, message: 'Database files removed' }) };
	assert.equal((await state.common.manage('reset-database')).message, '数据库文件已删除');
	state.reply = { code: 1, stdout: JSON.stringify({ success: true }) };
	await assert.rejects(state.common.manage('clear-logs'));
	for (const success of [false, undefined, '1']) {
		state.reply = { code: 0, stdout: JSON.stringify({ success, message: 'not confirmed' }) };
		await assert.rejects(state.common.manage('clear-logs'), /not confirmed/);
	}
	for (const stdout of ['', 'null', '[]', 'malformed']) {
		state.reply = { code: 0, stdout };
		await assert.rejects(state.common.manage('clear-logs'), /Invalid reply/);
	}
});

test('polls preserve focused component links and their names identify the target service', async () => {
	const { refs, status, poll, document } = await overview({ core_running: true });
	const core = refs.core.lastElementChild;
	core.focus();
	assert.equal(core.attrs['aria-label'], 'Open Settings · EasyTier Core');
	assert.equal(refs.web.lastElementChild.attrs['aria-label'], 'Open Settings · EasyTier Web');
	status.core_memory = '31.5 MiB';
	await poll();
	assert.equal(document.activeElement, refs.core.lastElementChild);
	assert.match(text(refs.core), /31\.5 MiB/);
	assert.equal(refs.corePath.attrs['aria-describedby'], 'et-path-hint');
	assert.equal(refs.progress.attrs['aria-label'], 'Upload progress');
});
