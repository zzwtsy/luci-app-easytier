import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createView } from '../lib/luci/diagnostics.mjs';

test('queries are serialized and an old source cannot replace the display or copied text', async () => {
	const { page, requests } = createView();
	const first = page.refresh(false);
	page.refresh(false);
	assert.equal(requests.length, 1);
	page.currentSource = 'node';
	page.refresh(true);
	assert.equal(requests.length, 1);
	requests[0].resolve({ output: 'old stats' });
	await new Promise(setImmediate);
	assert.equal(requests.length, 2);
	assert.deepEqual(requests[1].args, ['node']);
	assert.equal(page.currentText, '');
	requests[1].resolve({ output: 'current node' });
	await first;
	assert.equal(page.currentText, 'current node');
	assert.equal(page.refs.output.children.textContent, 'current node');
});

test('automatic refresh pauses in hidden pages and manual refresh keeps raw output for copying', async () => {
	const { page, requests, document, clipboard } = createView();
	document.hidden = true;
	await page.refresh(false);
	assert.equal(requests.length, 0);
	const pending = page.refresh(true);
	requests[0].resolve({ output: 'peer_rpc_errors 12' });
	await pending;
	assert.equal(page.refs.output.children.textContent, '节点 RPC 错误 12');
	assert.equal(page.refs.rawLabel.style.display, '');
	page.refs.raw.checked = true;
	page.refs.raw.attrs.change();
	assert.equal(page.refs.output.children.textContent, 'peer_rpc_errors 12');
	assert.equal(requests.length, 1);
	await page.copyOutput();
	assert.deepEqual(clipboard, ['peer_rpc_errors 12']);
});

test('ACL field translation preserves values and a failed request can be retried', async () => {
	const { page, requests } = createView();
	page.currentSource = 'acl';
	const failed = page.refresh(true);
	requests[0].reject(new Error('connection lost'));
	await failed;
	assert.equal(page.refs.output.children.attrs.role, 'alert');
	assert.match(page.refs.output.children.textContent, /Diagnostic query failed.*connection lost/);
	assert.equal(page.refs.refresh.textContent, 'Retry');
	const retried = page.refs.refresh.attrs.click();
	requests[1].resolve({ output: 'action: Drop, name: rule-1' });
	await retried;
	assert.equal(page.refs.refresh.textContent, 'Refresh');
	assert.match(page.refs.output.children.textContent, /^动作: 丢弃（不响应）/);
	assert.match(page.refs.output.children.textContent, /rule-1/);
	assert.equal(page.currentText, 'action: Drop, name: rule-1');
});

test('unsupported JSON output falls back to the selected source as plain text', async () => {
	for (const reply of [
		{ success: false, output: 'unsupported format' },
		{ output: 'unsupported format' },
		{ output: '{"unrelated":[{"id":"unknown"}]}' },
		{ output: '[{"instance_id":"one","result":[]},{"instance_id":"two","error":"timeout"}]' }
	]) {
		const { page, requests, changeSource } = createView();
		const pending = changeSource('peer');
		assert.deepEqual(requests[0].args, ['peer', 'json']);
		requests[0].resolve(reply);
		await new Promise(setImmediate);
		assert.deepEqual(requests[1].args, ['peer']);
		requests[1].resolve({ output: 'peer listing' });
		await pending;
		assert.equal(page.currentText, 'peer listing');
		assert.equal(page.refs.output.children.textContent, 'peer listing');
	}
});

test('a source change clears the old result immediately and a failure leaves nothing to copy', async () => {
	const { page, requests, clipboard, changeSource } = createView();
	const { copy, output, updated } = page.refs;
	assert.equal(copy.getAttribute('aria-disabled'), 'true');
	const stats = page.refresh(true);
	requests[0].resolve({ output: 'previous statistics' });
	await stats;
	assert.equal(copy.getAttribute('aria-disabled'), 'false');
	assert.match(updated.textContent, /^Last updated:/);

	const pending = changeSource('node');
	assert.equal(copy.getAttribute('aria-disabled'), 'true');
	assert.equal(updated.textContent, '');
	assert.equal(output.children.textContent, 'Loading…');
	await page.copyOutput();
	requests[1].reject(new Error('connection lost'));
	await pending;
	assert.equal(copy.getAttribute('aria-disabled'), 'true');
	assert.equal(updated.textContent, '');
	assert.match(output.children.textContent, /connection lost/);
	await page.copyOutput();
	assert.deepEqual(clipboard, []);
});

test('polling disables copy and an obsolete JSON response does not start a fallback query', async () => {
	const { page, requests, clipboard, changeSource } = createView();
	const first = changeSource('peer');
	const raw = '[{"hostname":"router"}]';
	requests[0].resolve({ output: raw });
	await first;
	await page.refs.copy.attrs.click();
	assert.deepEqual(clipboard, [raw]);
	const polling = page.refresh(false);
	assert.equal(page.refs.copy.getAttribute('aria-disabled'), 'true');
	await page.copyOutput();
	changeSource('log');
	assert.equal(page.refs.output.children.textContent, 'Loading…');
	assert.equal(page.refs.updated.textContent, '');
	requests[1].resolve({ output: 'unrecognized format' });
	await new Promise(setImmediate);
	assert.equal(requests[2].action, 'logs');
	requests[2].resolve({ output: 'current log' });
	await polling;
	assert.equal(page.refs.copy.getAttribute('aria-disabled'), 'false');
	await page.copyOutput();
	assert.deepEqual(clipboard, [raw, 'current log']);
});

test('rapid source changes request only the latest selection and reject unknown sources', async () => {
	const { page, requests, changeSource } = createView();
	const first = changeSource('node');
	changeSource('log');
	changeSource('route');
	changeSource('node');
	assert.equal(requests.length, 1);
	requests[0].resolve({ output: 'obsolete' });
	await new Promise(setImmediate);
	assert.equal(requests.length, 2);
	assert.deepEqual(requests[1].args, ['node']);
	assert.equal(page.refs.copy.getAttribute('aria-disabled'), 'true');
	requests[1].resolve({ output: 'latest' });
	await first;
	assert.equal(page.currentText, 'latest');
	await changeSource('unsupported');
	assert.equal(requests.length, 2);
	assert.equal(page.refs.copy.getAttribute('aria-disabled'), 'true');
	assert.equal(page.refs.updated.textContent, '');
});

test('empty results show a message without putting placeholder text on the clipboard', async () => {
	for (const [key, output, label] of [
		['peer', '[]', 'No information available'],
		['stats', '  ', 'No information available'],
		['log', '', 'No EasyTier log entries are available.']
	]) {
		const { page, requests, clipboard, changeSource } = createView();
		const pending = changeSource(key);
		requests[0].resolve({ output });
		await pending;
		assert.equal(page.refs.output.children.textContent, label);
		assert.equal(page.refs.copy.getAttribute('aria-disabled'), 'true');
		await page.copyOutput();
		assert.deepEqual(clipboard, []);
	}
});

test('read-only diagnostics hide write actions and report helper failures without stale metadata', async () => {
	const { page, requests, clear, management, maintenance, changeSource } = createView(false);
	assert.equal(page.handleSave, null);
	assert.equal(page.handleSaveApply, null);
	assert.equal(page.handleReset, null);
	const log = changeSource('log');
	assert.equal(maintenance.style.display, 'none');
	await clear.attrs.click();
	assert.deepEqual(management, []);
	requests[0].resolve({ output: 'log output' });
	await log;
	assert.equal(page.refs.copy.getAttribute('aria-disabled'), 'false');
	const peer = changeSource('peer');
	requests[1].resolve({ output: 'EasyTier Core is not running' });
	await peer;
	assert.equal(requests.length, 2);
	assert.match(page.refs.output.children.textContent, /EasyTier Core 未运行/);
	const stats = changeSource('stats');
	requests[2].resolve({ success: false, output: 'command failed' });
	await stats;
	assert.match(page.refs.output.children.textContent, /command failed/);
	assert.equal(page.refs.updated.textContent, '');
	assert.equal(page.refs.copy.getAttribute('aria-disabled'), 'true');
});

test('source groups and deep links only select known diagnostic queries', async () => {
	const { page, requests, select, changeSource, window } = createView(true, '#log');
	assert.equal(select.value, 'log');
	assert.equal(select.children.length, 4);
	assert.equal(select.children[0].tag, 'optgroup');
	assert.deepEqual(Array.from(select.children[0].children, item => item.attrs.value), ['peer', 'route', 'log']);
	assert.equal(new Set(select.children.flatMap(group => group.children.map(item => item.attrs.value))).size, 12);
	const logs = page.refresh(false);
	assert.equal(requests[0].action, 'logs');
	assert.deepEqual(requests[0].args, ['core']);
	requests[0].resolve({ output: 'line' });
	await logs;
	const route = changeSource('route');
	assert.equal(window.location.hash, '#route');
	requests[1].resolve({ output: '[]' });
	await route;
	for (const hash of ['', '#peer', '#log%20--help', '#clear-logs', '#constructor'])
		assert.equal(createView(true, hash).page.currentSource, 'peer');
});

test('log maintenance is collapsed, separate from refresh and guarded by the active source', async () => {
	const { requests, management, maintenance, clear, changeSource, page, document } = createView(true, '#log');
	assert.equal(maintenance.open, false);
	assert.equal(maintenance.style.display, '');
	assert.ok(maintenance.children.includes(clear));
	assert.ok(!maintenance.children.includes(page.refs.refresh));
	maintenance.open = true;
	clear.focus();
	const clearing = clear.attrs.click();
	assert.equal(clear.getAttribute('aria-disabled'), 'true');
	clear.attrs.click();
	await new Promise(setImmediate);
	assert.deepEqual(management, ['clear-logs']);
	assert.equal(requests[0].action, 'logs');
	requests[0].resolve({ output: 'system log' });
	await clearing;
	assert.equal(document.activeElement, clear);
	assert.equal(clear.getAttribute('aria-disabled'), 'false');
	const stats = changeSource('stats');
	assert.equal(maintenance.open, false);
	assert.equal(maintenance.style.display, 'none');
	await clear.attrs.click();
	assert.deepEqual(management, ['clear-logs']);
	requests[1].resolve({ output: 'count' });
	await stats;
});

test('HTTP copy restores keyboard focus and unavailable copy actions never use previous text', async () => {
	const { page, requests, document, navigator, clipboard } = createView(true, '#log');
	const { output, copy } = page.refs;
	navigator.clipboard = null;
	let area;
	document.createElement = () => ({ style: {}, select() { document.activeElement = this; } });
	document.body = {
		appendChild(element) { area = element; },
		removeChild() { area = null; document.activeElement = null; }
	};
	document.execCommand = command => {
		assert.equal(command, 'copy');
		clipboard.push(area.value);
		return true;
	};
	const pending = page.refresh(true);
	requests[0].resolve({ output: 'log line' });
	await pending;
	copy.focus();
	await copy.attrs.click();
	assert.equal(document.activeElement, copy);
	assert.equal(area, null);
	output.firstElementChild.focus();
	output.firstElementChild.scrollTop = 85;
	const poll = page.pollFn();
	await copy.attrs.click();
	assert.deepEqual(clipboard, ['log line']);
	requests[1].resolve({ output: 'new line' });
	await poll;
	assert.equal(output.firstElementChild.scrollTop, 85);
	assert.equal(document.activeElement, output.firstElementChild);
});
