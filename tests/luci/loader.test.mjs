import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requiredModules } from '../lib/luci/loader.mjs';

test('LuCI imports skip comments, bind explicit and default aliases and stop at module code', () => {
	const source = [
		"'use strict';",
		"// 'require missing';",
		"'require view';",
		"/*\n'require easytier.peers as stale';\n*/",
		'  "require easytier.common as easytier";',
		"'require easytier.peers';",
		"return view.extend({});",
		"'require late';"
	].join('\n');
	assert.deepEqual([...requiredModules(source)], [
		['view', 'view'], ['easytier.common', 'easytier'], ['easytier.peers', 'easytier_peers']
	]);
});
