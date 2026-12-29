import assert from 'node:assert/strict';

export const uci = {
	load: async config => [config],
	sections(config, type) {
		assert.equal(config, 'easytier');
		assert.equal(type, 'easytier');
		return [{ '.name': 'main', '.type': type }];
	}
};
