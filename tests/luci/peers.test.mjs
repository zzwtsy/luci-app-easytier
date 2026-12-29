import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from '../lib/luci/loader.mjs';

const peers = loadModule('easytier/peers');

test('peer and route extraction preserves empty lists and rejects malformed or partial results', () => {
	const rows = [{ hostname: 'router' }];
	for (const source of ['peer', 'route']) {
		for (const reply of [rows, { [source + 's']: rows }, { data: rows }, { result: rows }])
			assert.deepEqual(peers.extractRows(reply, source), rows);
		assert.equal(peers.extractRows({ [source + 's']: [] }, source).length, 0);
		for (const reply of [null, {}, [null], [[]], [1], [{ result: rows }],
			[{ instance_id: 'a', result: rows }, { instance_id: 'b', error: 'failed' }]])
			assert.equal(peers.extractRows(reply, source), null);
	}
});

test('nodes with the same id retain their distinct instances without modifying CLI data', () => {
	const row = { id: '1', hostname: 'router' };
	const reply = ['home', 'office'].map(name => ({ instance_id: name, instance_name: name, result: [row] }));
	assert.deepEqual(Array.from(peers.extractRows(reply, 'peer'), entry => ({ ...entry })), [
		{ ...row, instance_id: 'home', instance_name: 'home' }, { ...row, instance_id: 'office', instance_name: 'office' }
	]);
	assert.deepEqual(row, { id: '1', hostname: 'router' });
});

test('peer summaries distinguish missing values from zero and do not duplicate units', () => {
	assert.deepEqual({ ...peers.peerSummary({ id: 0, ipv6: 'fd00::1', cost: 'P2P', lat_ms: 0, loss_rate: '0%' }) },
		{ name: '0', ip: 'fd00::1', connection: 'Direct', latency: '0 ms', loss: '0%' });
	assert.deepEqual({ ...peers.peerSummary({ hostname: '*', name: 'peer', cost: 'relay', lat_ms: '2 ms', loss_rate: '-' }) },
		{ name: 'peer', ip: '—', connection: 'Relay', latency: '2 ms', loss: '—' });
});
