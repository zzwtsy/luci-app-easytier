import assert from 'node:assert/strict';
import { test } from 'node:test';
import { text } from '../lib/luci/dom.mjs';
import { overview } from '../lib/luci/overview.mjs';

test('saving binary paths stages only the requested settings and does not apply unrelated changes', async () => {
	const state = await overview();
	const { refs } = state;
	state.select();
	assert.match(text(refs.targets), /\/usr\/bin\/easytier-cli/);
	refs.corePath.value = '/tmp/../invalid';
	refs.corePath.input();
	await refs.save.click();
	assert.equal(state.staged, undefined);
	refs.corePath.value = '/opt/easytier-core';
	refs.corePath.input();
	assert.equal(refs.install.disabled, true);
	await refs.save.click();
	assert.equal(state.staged, true);
	assert.equal(state.indicator, true);
	assert.equal(state.applied, undefined);
	assert.equal(state.saved.easytierbin, refs.corePath.value);
	assert.equal('webbin' in state.saved, false);
	assert.equal(refs.save.disabled, true);
	assert.equal(refs.install.disabled, true);
	state.status.easytierbin = refs.corePath.value;
	await state.poll();
	assert.equal(refs.install.disabled, false);
	assert.match(text(refs.targets), /\/opt\/easytier-cli/);
});

test('upload rechecks paths before transfer and installation, including concurrent UCI edits', async () => {
	const state = await overview();
	state.select();
	state.changes = [['set', 'main', 'webbin', '/opt/other']];
	await state.refs.install.click();
	assert.equal(state.uploads, 0);
	state.changes = [['set', 'main', 'enabled', '1']];
	state.duringUpload = () => { state.status.webbin = '/opt/other'; };
	await state.refs.install.click();
	assert.equal(state.uploads, 1);
	assert.deepEqual(state.management, []);
	assert.equal(state.refs.install.disabled, true);
	assert.equal(state.refs.progress.style.display, 'none');
	assert.match(text(state.refs.message), /easytier-upload/);
});

test('HTTP 200 with an upload error, wrong size or malformed reply cannot install a stale file', async () => {
	const state = await overview();
	state.select('release.zip');
	for (const response of [{ failure: [1, 'failed'], size: 12 }, { size: 11 }, null]) {
		state.response = response;
		await state.refs.install.click();
		assert.match(text(state.refs.message), /rejected/);
	}
	assert.deepEqual(state.management, []);
	state.response = { size: 12 };
	await state.refs.install.click();
	assert.deepEqual(state.management, [['install-upload', 'release.zip']]);
	assert.match(text(state.refs.message), /Installation complete/);
	assert.deepEqual(state.actions, []);
});

test('upload uses the LuCI session, fixed staging path and owner-only permissions', async () => {
	const state = await overview();
	state.select('release.tar.gz');
	const { file, install, progress } = state.refs;
	let progressValue;
	state.duringUpload = request => {
		request.upload.onprogress({ lengthComputable: true, loaded: 3, total: 12 });
		progressValue = progress.value;
	};
	await install.click();
	assert.deepEqual(state.request.openArgs, ['POST', '/cgi-bin/cgi-upload', true]);
	assert.equal(state.request.responseType, 'json');
	assert.deepEqual(state.body.fields, [
		['sessionid', 'test-session'], ['filename', '/tmp/easytier-upload'],
		['filemode', '600'], ['filedata', file.files[0], 'release.tar.gz']
	]);
	assert.equal(progressValue, 25);
	assert.deepEqual(state.management, [['install-upload', 'release.tar.gz']]);
});

test('unsupported, empty or oversized uploads stop before sending the file', async () => {
	const state = await overview();
	for (const [name, size] of [['easytier.exe', 12], ['release.zip', 0], ['easytier-cli', 100 * 1024 * 1024 + 1]]) {
		state.select(name, size);
		await state.refs.install.click();
		assert.match(text(state.refs.message), /Unsupported|100 MiB/);
	}
	assert.equal(state.uploads, 0);
	assert.deepEqual(state.management, []);
});

test('a rejected, aborted or failed transfer unlocks the controls for a clean retry', async () => {
	const state = await overview();
	state.select('release.tgz');
	const { install, progress, message } = state.refs;
	for (const [event, status, expected] of [
		['onload', 403, /rejected/], ['onabort', 0, /request failed/], ['onerror', 0, /request failed/]
	]) {
		state.uploadEvent = event;
		state.httpStatus = status;
		await install.click();
		assert.match(text(message), expected);
		assert.equal(progress.style.display, 'none');
		assert.equal(install.disabled, false);
		assert.deepEqual(state.management, []);
	}
	state.uploadEvent = 'onload';
	state.httpStatus = 200;
	await install.click();
	assert.equal(state.uploads, 4);
	assert.deepEqual(state.management, [['install-upload', 'release.tgz']]);
});
