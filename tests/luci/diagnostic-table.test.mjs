import assert from 'node:assert/strict';
import { test } from 'node:test';
import derpPeers from '../fixtures/peers-2.7.2-derp.json' with { type: 'json' };
import { createView } from '../lib/luci/diagnostics.mjs';
import { text } from '../lib/luci/dom.mjs';

test('DERP internal links stay visible in diagnostics and unchanged in the raw output', async () => {
	const { page, requests } = createView(true, '#peer');
	const { output, raw } = page.refs;
	const original = JSON.stringify(derpPeers);
	const pending = page.refresh(true);
	requests[0].resolve({ output: original });
	await pending;
	assert.match(text(output), /overlay-976993051.*Internal link \(ring\)/);
	raw.checked = true;
	raw.attrs.change();
	assert.equal(text(output), original);
});

test('peer details, local filtering and numeric sorting leave the raw response intact across polls', async () => {
	const { page, requests, clipboard, polling, interval, changeSource } = createView(true, '#peer');
	const { output, search, sort, raw, filters, rawLabel } = page.refs;
	const rows = [
		{ hostname: 'router', ipv4: '10.0.0.1', cost: 'Local', lat_ms: '-', loss_rate: '-', id: '1' },
		{ hostname: 'node10', ipv4: '10.0.0.10', cost: 'p2p', lat_ms: '10.01', loss_rate: '1.2%', id: '2' },
		{ hostname: 'node2', ipv4: '10.0.0.2', cost: 'relay', lat_ms: '2.59', loss_rate: '10.0%', id: '3',
			tunnel_proto: 'udp', nat_type: 'FullCone', version: '2.7.0', rx_bytes: '1 kB', extra: { test: '<script>' } }
	];
	const original = JSON.stringify([{ instance_id: 'a', instance_name: 'Home', result: rows }], null, 2);
	const first = page.refresh(true);
	requests[0].resolve({ output: original });
	await first;
	assert.equal(filters.style.display, '');
	assert.equal(output.children.attrs.class, 'et-scroll');
	const table = () => output.children.children[0];
	const body = () => table().children[1].children;
	const names = () => Array.from(body(), row => text(row.children[0]));
	const order = value => { sort.value = value; sort.attrs.change(); };
	const filter = query => { search.value = query; search.attrs.input(); };
	assert.deepEqual(Array.from(table().children[0].children[0].children, text),
		['Node', 'Virtual IP', 'Connection', 'Latency', 'Packet Loss', 'Details']);
	assert.equal(table().attrs.class, 'et-peer-table');
	assert.equal(table().attrs.role, 'table');
	assert.equal(table().children[0].attrs.role, 'rowgroup');
	assert.equal(body()[1].attrs.role, 'row');
	assert.equal(body()[1].children[3].attrs.role, 'cell');
	assert.equal(body()[1].children[3].attrs['data-label'], 'Latency');
	assert.deepEqual(Array.from(body()[1].children.slice(0, 5), text), ['node10', '10.0.0.10', 'Direct', '10.01 ms', '1.2%']);
	assert.deepEqual(names(), ['router', 'node10', 'node2']);
	order('ip');
	assert.deepEqual(names(), ['router', 'node2', 'node10']);
	order('latency');
	assert.deepEqual(names(), ['node2', 'node10', 'router']);
	order('-latency');
	assert.deepEqual(names(), ['node10', 'node2', 'router']);
	order('-loss');
	assert.deepEqual(names(), ['node2', 'node10', 'router']);
	assert.equal(table().children[0].children[0].children[4].getAttribute('aria-sort'), 'descending');
	filter('unknown');
	assert.equal(text(output), 'No matching nodes.');
	filter('NODE');
	assert.deepEqual(names(), ['node2', 'node10']);
	const details = () => body()[0].children[5].children[0];
	assert.equal(details().tag, 'details');
	assert.equal(details().children[0].getAttribute('aria-label'), 'Details for node2');
	assert.equal(details().open, false);
	assert.match(text(details()), /Instance Name +Home/);
	assert.match(text(details()), /NAT Type +FullCone/);
	assert.match(text(details()), /extra +\{"test":"<script>"\}/);
	assert.equal(Array.isArray(details().children[1].children), true);
	details().open = true;
	details().toggle();
	await page.copyOutput();
	assert.deepEqual(clipboard, [original]);
	raw.checked = true;
	raw.attrs.change();
	assert.equal(filters.style.display, 'none');
	assert.equal(text(output), original);
	raw.checked = false;
	raw.attrs.change();
	assert.equal(details().open, true);
	assert.equal(requests.length, 1);

	interval.value = '5';
	interval.change();
	interval.value = '10';
	interval.change();
	assert.deepEqual([...polling.values()], [10]);
	output.children.scrollLeft = 230;
	const refreshing = page.pollFn();
	assert.equal(page.refs.copy.getAttribute('aria-disabled'), 'true');
	requests[1].resolve({ output: original.replace('node2', 'node3') });
	await refreshing;
	assert.deepEqual(names(), ['node3', 'node10']);
	assert.equal(output.children.scrollLeft, 230);
	assert.equal(details().open, true);
	interval.value = '0';
	interval.change();
	assert.equal(polling.size, 0);
	const logs = changeSource('log');
	assert.equal(filters.style.display, 'none');
	assert.equal(rawLabel.style.display, 'none');
	assert.equal(search.value, '');
	assert.equal(sort.value, '');
	requests[2].resolve({ output: 'system log' });
	await logs;
	assert.equal(rawLabel.style.display, 'none');
});

test('route output keeps additional fields in details and uses text nodes for untrusted values', async () => {
	const { page, requests } = createView(true, '#route');
	const hostile = '<img src=x onerror="alert(1)">';
	const pending = page.refresh(false);
	const output = JSON.stringify({ routes: [{
		hostname: hostile, ipv4: '10.0.0.1/24', proxy_cidrs: '', next_hop_hostname: 'Local',
		next_hop_ipv4: '-', path_len: 0, path_latency: 0, [hostile]: 'unexpected'
	}] });
	assert.deepEqual(requests[0].args, ['route', 'json']);
	requests[0].resolve({ output });
	await pending;
	const cells = page.refs.output.children.children[0].children[1].children[0].children;
	assert.equal(cells.length, 6);
	assert.ok(Array.isArray(cells[0].children));
	assert.equal(text(cells[0]), hostile);
	assert.equal(text(cells[4]), '0');
	assert.match(text(cells[5]), /Path Latency \(ms\) +0/);
	assert.ok(text(cells[5]).includes(hostile));
	assert.equal(page.refs.filters.style.display, 'none');
	assert.equal(page.currentText, output);
});

test('polling retains keyboard focus by instance and node across reorder, removal and failure', async () => {
	const { page, document, requests } = createView(true, '#peer');
	const { output, search, refresh, updated } = page.refs;
	async function pollRows(rows) {
		const pending = page.pollFn();
		assert.equal(output.getAttribute('aria-busy'), 'true');
		requests.at(-1).resolve({ output: JSON.stringify(rows) });
		await pending;
		assert.equal(output.getAttribute('aria-busy'), 'false');
	}
	const first = { instance_id: 'a', hostname: 'A', id: '1' };
	const second = { instance_id: 'b', hostname: 'B', id: '1' };
	await pollRows([first, second]);
	const summary = index => output.querySelectorAll('summary')[index];
	const original = summary(0);
	original.focus();
	await pollRows([first, second]);
	assert.equal(summary(0), original, 'unchanged results should keep the existing DOM');
	assert.equal(updated.getAttribute('aria-live'), 'off');
	await pollRows([second, first]);
	assert.equal(document.activeElement, summary(1));
	await pollRows([second]);
	assert.equal(document.activeElement, output.firstElementChild);
	search.focus();
	await pollRows([first]);
	assert.equal(document.activeElement, search);

	const failed = page.pollFn();
	requests.at(-1).reject(new Error('offline'));
	await failed;
	assert.equal(document.activeElement, refresh);
	const alert = output.firstElementChild;
	assert.equal(alert.getAttribute('role'), 'alert');
	const repeated = page.pollFn();
	requests.at(-1).reject(new Error('offline'));
	await repeated;
	assert.equal(output.firstElementChild, alert, 'do not announce identical errors on every poll');
	const retry = refresh.attrs.click();
	assert.equal(updated.getAttribute('aria-live'), 'polite');
	assert.equal(refresh.getAttribute('aria-disabled'), 'true');
	assert.equal(refresh.attrs.click(), retry);
	requests.at(-1).resolve({ output: '[]' });
	await retry;
	assert.equal(refresh.getAttribute('aria-disabled'), 'false');
	assert.equal(document.activeElement, refresh);
});
