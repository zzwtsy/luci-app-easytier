import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acl, menu } from '../lib/luci/menu.mjs';

test('the VPN menu opens Overview and each tab targets its own EasyTier view', () => {
	const root = 'admin/vpn/easytier';
	const views = ['status', 'config', 'diagnostics', 'toml', 'web'];
	assert.deepEqual(Object.keys(menu).sort(), [root, ...views.map(view => root + '/' + view)].sort());
	assert.deepEqual(menu[root].action, { type: 'alias', path: root + '/status' });
	for (const view of views)
		assert.deepEqual(menu[root + '/' + view].action, { type: 'view', path: 'easytier/' + view }, view);
});

test('the alias and all views require the packaged EasyTier ACL group', () => {
	assert.ok(Object.hasOwn(acl, 'luci-app-easytier'));
	for (const [path, entry] of Object.entries(menu))
		assert.deepEqual(entry.depends.acl, ['luci-app-easytier'], path);
});
