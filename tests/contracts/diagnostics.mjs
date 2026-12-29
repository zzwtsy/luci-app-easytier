// Exercise LuCI's real source list, common.js and fallback path without calling rpcd.
import { loadModule } from '../lib/luci/loader.mjs';

const calls = [];
const diagnostic = loadModule('easytier/diagnostic', {
	fs: {
		async exec(path, args) {
			calls.push([path, ...args]);
			return { code: 0, stdout: JSON.stringify({ output: 'plain text' }) };
		}
	}
});

const requests = [];
for (const { key } of diagnostic.groups.flatMap(group => group.items)) {
	await diagnostic.query(key, () => false);
	requests.push([key, calls.splice(0)]);
}
console.log(JSON.stringify(requests));
